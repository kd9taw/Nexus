// @vitest-environment jsdom
//
// A PANEL'S HANDLES (features/boards/BoardHandles) and the Size dialog (BoardSizeDialog). jsdom lays nothing out, so boxes are given here; that a handle is where its panel's
// edge is in a real window, big enough to hit and never over the strip or the dock, is Chrome's to hold (the boardedit
// probe).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CORNER_HIT_EDIT_PX, HANDLE_HIT_EDIT_PX, HANDLE_HIT_LIVE_PX, PanelHandle, handlesOf, readoutOf, type Handle } from './BoardHandles'
import { BoardSizeDialog, widthRange } from './BoardSizeDialog'
import { setBoardEditApi, type BoardEditApi, type BoardEditAt, type PanelGestures, type ResizeOutcome } from './boardEditMode'
import type { PanelSize } from './boardEdit'
import { BOARD_GAP_PX } from './boardGrid'

const AT: BoardEditAt = { region: 'canvas', tier: 'lg', canvas: { widthPx: 1200, fontPx: 13 } }
const size = (over: Partial<PanelSize> = {}): PanelSize => ({ units: 8, of: 24, strip: false, left: true, right: true, top: true, bottom: true, twelfths: 6, ...over })
const PANEL = { x: 300, y: 100, w: 400, h: 300 }
const CELL = { x: 300, y: 60, w: 400, h: 340 }
const ids = (hs: Handle[]) => hs.map((h) => h.id).sort()

afterEach(() => {
  setBoardEditApi(null)
  delete document.documentElement.dataset.viewport
  document.body.className = ''
  cleanup()
})

describe('handlesOf: four edges and four corners, from the panel’s own box', () => {
  it('a feed with something on every side has all eight; each edge is centred on the middle of the gap beside the panel', () => {
    const hs = handlesOf(PANEL, CELL, size(), false)
    expect(ids(hs)).toEqual(['bottom', 'bottom-left', 'bottom-right', 'left', 'right', 'top', 'top-left', 'top-right'])
    const by = (id: string) => hs.find((h) => h.id === id)!
    const half = BOARD_GAP_PX / 2
    // Left and right are the CELL'S edges (a stacked panel's column is its cell's); top and bottom the panel's own.
    expect(by('left').box.x + by('left').box.w / 2).toBe(CELL.x - half)
    expect(by('right').box.x + by('right').box.w / 2).toBe(CELL.x + CELL.w + half)
    expect(by('top').box.y + by('top').box.h / 2).toBe(PANEL.y - half)
    expect(by('bottom').box.y + by('bottom').box.h / 2).toBe(PANEL.y + PANEL.h + half)
    // An edge's bar lies along the panel's own side, inside its ends: the title bar's ends are left to its buttons.
    expect(by('top').box.x).toBeGreaterThan(PANEL.x + CORNER_HIT_EDIT_PX)
    expect(by('top').box.x + by('top').box.w).toBeLessThan(PANEL.x + PANEL.w - CORNER_HIT_EDIT_PX)
    expect([by('left').x, by('left').y, by('top').x, by('top').y]).toEqual(['left', null, null, 'top'])
    expect([by('bottom-right').x, by('bottom-right').y]).toEqual(['right', 'bottom'])
  })

  it('in edit mode every hit area is at least 24 px each way, a corner 28; outside it a handle is the gap and a few pixels', () => {
    for (const h of handlesOf(PANEL, CELL, size(), false)) {
      expect(Math.min(h.box.w, h.box.h), h.id).toBeGreaterThanOrEqual(h.x && h.y ? CORNER_HIT_EDIT_PX : HANDLE_HIT_EDIT_PX)
    }
    expect(HANDLE_HIT_EDIT_PX).toBeGreaterThanOrEqual(24)
    for (const h of handlesOf(PANEL, CELL, size(), true)) expect(Math.min(h.box.w, h.box.h), h.id).toBe(HANDLE_HIT_LIVE_PX)
    // A live handle reaches no more than a few pixels into either panel.
    expect((HANDLE_HIT_LIVE_PX - BOARD_GAP_PX) / 2).toBeLessThanOrEqual(4)
    // A small panel keeps its edges at the floor and drops its corners rather than have them cover its edges.
    const small = handlesOf({ x: 0, y: 0, w: 60, h: 40 }, { x: 0, y: 0, w: 60, h: 40 }, size(), false)
    expect(ids(small)).toEqual(['bottom', 'left', 'right', 'top'])
    for (const h of small) expect(Math.min(h.box.w, h.box.h)).toBeGreaterThanOrEqual(HANDLE_HIT_EDIT_PX)
  })

  it('the canvas’s own edge has no handle; a strip’s top and bottom are drawn fixed in edit mode and not at all outside it; its corners are its width', () => {
    expect(ids(handlesOf(PANEL, CELL, size({ left: false, top: false }), false))).toEqual(['bottom', 'bottom-left', 'bottom-right', 'right', 'top-right'])
    const strip = handlesOf(PANEL, CELL, size({ strip: true, top: false, bottom: false, twelfths: null }), false)
    expect(strip.filter((h) => h.fixed).map((h) => h.id).sort()).toEqual(['bottom', 'top'])
    expect(strip.filter((h) => h.x && !h.fixed).every((h) => h.y == null), 'a strip’s corner moved its height').toBe(true)
    expect(ids(handlesOf(PANEL, CELL, size({ strip: true, top: false, bottom: false, twelfths: null }), true)).filter((id) => id === 'top' || id === 'bottom')).toEqual([])
    expect(handlesOf(PANEL, CELL, size({ left: false, right: false, top: false, bottom: false }), false)).toEqual([])
  })

  it('the readout names both sides of a left or right edge in guide units, and a height in twelfths', () => {
    const out: ResizeOutcome = { size: size({ units: 10, twelfths: 7 }), across: { key: 'b', units: 14 } }
    const name = (k: string) => `<${k}>`
    expect(readoutOf(out, 'VFO A', name, { x: true, y: false })).toBe('VFO A 10 · <b> 14')
    expect(readoutOf({ ...out, across: null }, 'VFO A', name, { x: true, y: false })).toBe('VFO A 10 of 24')
    expect(readoutOf(out, 'VFO A', name, { x: false, y: true })).toBe('height 7 of 12')
    expect(readoutOf(out, 'VFO A', name, { x: true, y: true })).toBe('VFO A 10 · <b> 14 · height 7 of 12')
    expect(readoutOf(null, 'VFO A', name, { x: true, y: true })).toBe('VFO A')
  })
})

describe('a handle dragged', () => {
  const handle = (over: Partial<Handle> = {}): Handle => ({ id: 'right', x: 'right', y: null, fixed: false, box: { x: 100, y: 100, w: 24, h: 120 }, ...over })
  /** The engine takes up to `max` units to the right and `max` to the left. */
  function gestures(max = 3, over: Partial<PanelGestures> = {}) {
    const resize = vi.fn((_key: string, by: Record<string, number>, _at: BoardEditAt, _opts?: { line?: boolean; dry?: boolean }): ResizeOutcome | null => {
      const n = by.right ?? by.left ?? by.bottom ?? by.top ?? 0
      return Math.abs(n) <= max ? { size: size({ units: 8 + (by.right ?? 0), twelfths: 6 + (by.bottom ?? 0) }), across: by.right != null ? { key: 'b', units: 8 - by.right } : null } : null
    })
    const g: PanelGestures = { place: 'ft', paused: false, nameOf: (w) => `<${w}>`, move: () => false, resize, sizeOf: () => size(), ...over }
    return { g, resize, applied: () => resize.mock.calls.filter((c) => c[3]?.dry !== true) }
  }
  const draw = (g: PanelGestures, h: Handle = handle(), live = false) => render(<PanelHandle handle={h} panel="a" name="VFO A" nameOfKey={(k) => `<${k}>`} gestures={g} at={AT} unitPx={50} twelfthPx={20} live={live} />)
  const el = () => document.querySelector<HTMLElement>('.board-edit-handle')!
  const pointer = (type: string, x: number, y: number, more: Record<string, unknown> = {}) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, shiftKey: false, ...more })))

  it('follows the pointer in whole units as a preview, reads out both sides by name, and asks the board to change once, on the release', () => {
    const { g, applied } = gestures()
    draw(g)
    expect(el().getAttribute('aria-hidden')).toBe('true')
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112 + 104, 160)
    expect(el().style.transform).toBe('translate(100px, 0px)')
    expect(el().textContent).toBe('VFO A 10 · <b> 6')
    expect(applied(), 'the board was asked to change during the drag').toEqual([])
    pointer('pointerup', 216, 160)
    expect(applied().map((c) => [c[0], c[1], c[3]])).toEqual([['a', { right: 2 }, { line: false }]])
    expect(el().style.transform).toBe('')
    expect(document.body.classList.contains('resizing')).toBe(false)
  })

  it('stops where the engine stops and says so in words; a press that does not reach a step asks for nothing', () => {
    const { g, applied } = gestures(3)
    draw(g)
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112 + 500, 160)
    expect(el().style.transform).toBe('translate(150px, 0px)')
    expect(el().hasAttribute('data-limit')).toBe(true)
    expect(el().textContent).toContain('at its limit')
    pointer('pointerup', 612, 160)
    expect(applied().map((c) => c[1])).toEqual([{ right: 3 }])
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112 + 10, 160)
    pointer('pointerup', 122, 160)
    expect(applied().length).toBe(1)
  })

  it('Shift moves the whole line: held at the press, or pressed during the drag', () => {
    const { g, applied } = gestures()
    draw(g)
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112 + 50, 160, { shiftKey: true })
    expect(el().textContent).toContain('whole line')
    pointer('pointerup', 162, 160)
    expect(applied().map((c) => [c[1], c[3]])).toEqual([[{ right: 1 }, { line: true }]])
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112 + 50, 160)
    expect(el().textContent).not.toContain('whole line')
    act(() => void window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Shift' })))
    expect(el().textContent).toContain('whole line')
    act(() => void window.dispatchEvent(Object.assign(new Event('keyup'), { key: 'Shift' })))
    expect(el().textContent).not.toContain('whole line')
    pointer('pointerup', 162, 160)
    expect(applied()[1][3]).toEqual({ line: false })
  })

  it('a corner asks for both edges in one step', () => {
    const { g, applied } = gestures()
    draw(g, handle({ id: 'bottom-right', x: 'right', y: 'bottom', box: { x: 100, y: 100, w: 28, h: 28 } }))
    fireEvent.pointerDown(el(), { button: 0, clientX: 110, clientY: 110 })
    pointer('pointermove', 110 + 100, 110 + 41)
    expect(el().style.transform).toBe('translate(100px, 40px)')
    pointer('pointerup', 210, 151)
    expect(applied().map((c) => c[1])).toEqual([{ right: 2, bottom: 2 }])
  })

  it('Esc cancels and is not swallowed; the window losing the keyboard cancels; the release after either asks for nothing', () => {
    const { g, applied } = gestures()
    draw(g)
    for (const end of [() => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })), () => window.dispatchEvent(new Event('blur'))]) {
      fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
      pointer('pointermove', 112 + 100, 160)
      expect(el().hasAttribute('data-dragging')).toBe(true)
      let notPrevented = false
      act(() => void (notPrevented = end()))
      expect(notPrevented, 'the key was prevented').toBe(true)
      expect([el().hasAttribute('data-dragging'), el().style.transform, document.body.classList.contains('resizing')]).toEqual([false, '', false])
      pointer('pointerup', 212, 160)
    }
    expect(applied()).toEqual([])
  })

  it('a drag does not stay armed: a move with no button held ends it and drops nothing; the handle losing the pointer alone does not', () => {
    const { g, applied } = gestures()
    draw(g)
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 212, 160, { buttons: 1 })
    // The browser took the pointer back from the handle: the drag is followed on the window, and goes on.
    act(() => void el().dispatchEvent(new Event('lostpointercapture')))
    pointer('pointermove', 262, 160, { buttons: 1 })
    expect([el().hasAttribute('data-dragging'), el().style.transform]).toEqual([true, 'translate(150px, 0px)'])
    pointer('pointermove', 262, 160, { buttons: 0 })
    expect([el().hasAttribute('data-dragging'), el().style.transform]).toEqual([false, ''])
    pointer('pointerup', 262, 160)
    expect(applied()).toEqual([])
  })

  it('paused (on the air), a press drags nothing and says why; a fixed handle takes no drag and says it is fixed', () => {
    const sayPaused = vi.fn()
    const { g, resize } = gestures(3, { paused: true, sayPaused })
    draw(g)
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 212, 160)
    pointer('pointerup', 212, 160)
    expect([sayPaused.mock.calls.length, resize.mock.calls.length, el().hasAttribute('data-dragging')]).toEqual([1, 0, false])
    cleanup()
    const free = gestures()
    draw(free.g, handle({ id: 'top', x: null, y: 'top', fixed: true }))
    expect([el().hasAttribute('data-fixed'), el().textContent, el().title]).toEqual([true, 'Fixed height', 'Fixed height'])
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 112, 260)
    pointer('pointerup', 112, 260)
    expect(free.resize).not.toHaveBeenCalled()
  })

  it('a handle that goes while it is dragged (its board changed, a transmission began) drops the drag: the release asks for nothing', () => {
    const { g, applied } = gestures()
    const r = draw(g)
    fireEvent.pointerDown(el(), { button: 0, clientX: 112, clientY: 160 })
    pointer('pointermove', 212, 160)
    r.unmount()
    expect(document.body.classList.contains('resizing')).toBe(false)
    pointer('pointerup', 212, 160)
    expect(applied()).toEqual([])
  })
})

describe('the Size dialog: a panel’s size with numbers', () => {
  function api(max = 12, min = 4, over: Partial<BoardEditApi> = {}) {
    let units = 8
    const widen = vi.fn((_k: string, n: number) => void (units += n))
    const heighten = vi.fn()
    const a = {
      paused: false,
      sizeOf: () => size({ units, twelfths: 6 }),
      resize: (_k: string, by: Record<string, number>) => (units + (by.right ?? 0) >= min && units + (by.right ?? 0) <= max ? { size: size({ units: units + (by.right ?? 0) }), across: null } : null),
      widen,
      heighten,
      ...over,
    } as unknown as BoardEditApi
    return { a, widen, heighten }
  }

  it('widthRange asks the engine how far the panel can go each way', () => {
    expect(widthRange(api().a, 'k', AT)).toEqual({ min: 4, max: 12 })
    const pinned = api(12, 4, { sizeOf: () => size({ left: false, right: false }) } as Partial<BoardEditApi>)
    expect(widthRange(pinned.a, 'k', AT)).toEqual({ min: 8, max: 8 })
  })

  it('says the width in units and percent with its narrowest and widest, and each button asks the owner for one step', () => {
    const { a, widen, heighten } = api()
    render(<BoardSizeDialog api={a} at={AT} panel="k" name="Spots" gear={false} onClose={() => {}} />)
    expect(screen.getByRole('dialog').textContent).toContain('Size of Spots')
    expect(document.querySelector('[data-size-width]')!.textContent).toBe('8 of 24 (33 %)')
    expect(screen.getByRole('dialog').textContent).toContain('Narrowest here 4, widest 12 of 24')
    expect(document.querySelector('[data-size-height]')!.textContent).toBe('6 of 12 (50 %)')
    fireEvent.click(screen.getByRole('button', { name: 'Wider' }))
    fireEvent.click(screen.getByRole('button', { name: 'Narrower' }))
    fireEvent.click(screen.getByRole('button', { name: 'Taller' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }))
    expect(widen.mock.calls.map((c) => [c[0], c[1]])).toEqual([['k', 1], ['k', -1]])
    expect(heighten.mock.calls.map((c) => [c[0], c[1]])).toEqual([['k', 1], ['k', -1]])
    // Every button is a target of 28 px or more by its own rule (boardEdit.css); here, that each has a name.
    for (const b of screen.getAllByRole('button')) expect((b.getAttribute('aria-label') ?? b.textContent ?? '').trim().length).toBeGreaterThan(0)
  })

  it('a typed width is brought into the range and asked for as one step; a strip says its height is fixed, and where its ⚙ sizes it', () => {
    const { a, widen } = api()
    const r = render(<BoardSizeDialog api={a} at={AT} panel="k" name="Spots" gear={false} onClose={() => {}} />)
    const input = screen.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '30' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(widen.mock.calls.map((c) => c[1])).toEqual([4])
    r.unmount()
    const strip = api(12, 4, { sizeOf: () => size({ strip: true, top: false, bottom: false, twelfths: null }) } as Partial<BoardEditApi>)
    const s = render(<BoardSizeDialog api={strip.a} at={AT} panel="k" name="VFO B" gear onClose={() => {}} />)
    expect(document.querySelector('[data-size-height]')!.textContent).toBe('Fixed height. Size it with ⚙')
    expect(screen.queryByRole('button', { name: 'Taller' })).toBeNull()
    s.unmount()
    render(<BoardSizeDialog api={strip.a} at={AT} panel="k" name="VFO B" gear={false} onClose={() => {}} />)
    expect(document.querySelector('[data-size-height]')!.textContent).toBe('Fixed height: a strip is as tall as what is in it')
  })

  it('paused (on the air) every step is off; at an end of the range the button is off', () => {
    const paused = api(12, 4, { paused: true } as Partial<BoardEditApi>)
    const r = render(<BoardSizeDialog api={paused.a} at={AT} panel="k" name="Spots" gear={false} onClose={() => {}} />)
    for (const name of ['Wider', 'Narrower', 'Taller', 'Shorter']) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-disabled'), name).toBe('true')
      fireEvent.click(screen.getByRole('button', { name }))
    }
    expect([paused.widen.mock.calls.length, paused.heighten.mock.calls.length]).toEqual([0, 0])
    r.unmount()
    const end = api(8, 4)
    render(<BoardSizeDialog api={end.a} at={AT} panel="k" name="Spots" gear={false} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Wider' }).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Wider' }))
    expect(end.widen).not.toHaveBeenCalled()
  })
})

describe('a hit area is its size ON SCREEN, whatever the app’s own zoom', () => {
  it('drawn at two thirds (the smallest window), every handle is that much bigger in layout px: still 24 px to hit, a corner 28', () => {
    const z = 0.65
    for (const h of handlesOf(PANEL, CELL, size(), false, undefined, z)) expect(Math.min(h.box.w, h.box.h) * z, h.id).toBeGreaterThanOrEqual((h.x && h.y ? CORNER_HIT_EDIT_PX : HANDLE_HIT_EDIT_PX) - 0.01)
    for (const h of handlesOf(PANEL, CELL, size(), true, undefined, z)) expect(Math.min(h.box.w, h.box.h) * z, h.id).toBeCloseTo(HANDLE_HIT_LIVE_PX, 5)
    // Drawn larger than life nothing shrinks: the layout size stands, and the screen makes it bigger.
    for (const h of handlesOf(PANEL, CELL, size(), false, undefined, 1.75)) expect(Math.min(h.box.w, h.box.h), h.id).toBeGreaterThanOrEqual(HANDLE_HIT_EDIT_PX)
  })
})

describe('a handle is held inside its region', () => {
  it('at the region’s right edge and at its foot a handle stands inside the box: it adds nothing to scroll to and reaches nothing outside', () => {
    // A panel in the last column and the last row of a region 700 by 400: its top edge can move, its right and bottom cannot.
    const at = { x: 300, y: 100, w: 400, h: 300 }
    const hs = handlesOf(at, at, size({ right: false, bottom: false }), false, { w: 700, h: 400 })
    expect(hs.length).toBeGreaterThan(0)
    for (const h of hs) {
      expect(h.box.x, h.id).toBeGreaterThanOrEqual(0)
      expect(h.box.y, h.id).toBeGreaterThanOrEqual(0)
      expect(h.box.x + h.box.w, h.id).toBeLessThanOrEqual(700)
      expect(h.box.y + h.box.h, h.id).toBeLessThanOrEqual(400)
    }
    // The control: unheld, the corner at the region's right edge reaches past it.
    expect(handlesOf(at, at, size({ right: false, bottom: false }), false).some((h) => h.box.x + h.box.w > 700)).toBe(true)
  })
})
