// @vitest-environment jsdom
//
// A PANEL'S HANDLES (features/boards/BoardHandles), the Size dialog (BoardSizeDialog) and a board's gestures outside
// edit mode (BoardCanvas `live`). jsdom lays nothing out, so boxes are given here; that a handle is where its panel's
// edge is in a real window, big enough to hit and never over the strip or the dock, is Chrome's to hold (the boardedit
// and boardlive probes).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardFrame } from './BoardFrame'
import { CAP_LINE_PX, CORNER_HIT_EDIT_PX, HANDLE_HIT_EDIT_PX, HANDLE_HIT_LIVE_PX, PanelHandle, handlesOf, readoutOf, type Handle } from './BoardHandles'
import { BoardSizeDialog, widthRange } from './BoardSizeDialog'
import { __resetLiveGesturesForTests, onArrangeRequest, setBoardEditApi, setLiveGestures, type BoardEditApi, type BoardEditAt, type PanelGestures, type ResizeOutcome } from './boardEditMode'
import type { PanelSize } from './boardEdit'
import { BOARD_GAP_PX } from './boardGrid'
import { boardCatalog, coerceBoard, type Board } from './boardSchema'
import { BoardPane } from './BoardCanvas'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS } from './boards.testkit'

const [F1, F2, F3] = FILL_IDS
const [S1] = STRIP_IDS
const AT: BoardEditAt = { region: 'canvas', tier: 'lg', canvas: { widthPx: 1200, fontPx: 13 } }
const size = (over: Partial<PanelSize> = {}): PanelSize => ({ units: 8, of: 24, strip: false, left: true, right: true, top: true, bottom: true, twelfths: 6, ...over })
const PANEL = { x: 300, y: 100, w: 400, h: 300 }
const CELL = { x: 300, y: 60, w: 400, h: 340 }
const ids = (hs: Handle[]) => hs.map((h) => h.id).sort()

afterEach(() => {
  setBoardEditApi(null)
  __resetLiveGesturesForTests()
  onArrangeRequest(null)
  delete document.documentElement.dataset.viewport
  document.body.className = ''
  cleanup()
})

describe('handlesOf: four edges and four corners, from the panel’s own box', () => {
  it('a feed with something on every side has all eight; a side or bottom edge is centred on the middle of the gap beside the panel', () => {
    const hs = handlesOf(PANEL, CELL, size(), false)
    expect(ids(hs)).toEqual(['bottom', 'bottom-left', 'bottom-right', 'left', 'right', 'top', 'top-left', 'top-right'])
    const by = (id: string) => hs.find((h) => h.id === id)!
    const half = BOARD_GAP_PX / 2
    // Left and right are the CELL'S edges (a stacked panel's column is its cell's); top and bottom the panel's own.
    expect(by('left').box.x + by('left').box.w / 2).toBe(CELL.x - half)
    expect(by('right').box.x + by('right').box.w / 2).toBe(CELL.x + CELL.w + half)
    expect(by('bottom').box.y + by('bottom').box.h / 2).toBe(PANEL.y + PANEL.h + half)
    // An edge's bar lies along the panel's own side, inside its ends: the title bar's ends are left to its buttons.
    expect(by('top').box.x).toBeGreaterThan(PANEL.x + CORNER_HIT_EDIT_PX)
    expect(by('top').box.x + by('top').box.w).toBeLessThan(PANEL.x + PANEL.w - CORNER_HIT_EDIT_PX)
    expect([by('left').x, by('left').y, by('top').x, by('top').y]).toEqual(['left', null, null, 'top'])
    expect([by('bottom-right').x, by('bottom-right').y]).toEqual(['right', 'bottom'])
  })

  it('IN EDIT MODE NO HANDLE LIES OVER THE CAP’S OWN LINE, where its buttons are: the top edge’s and the top corners stand wholly above the panel, and a side handle starts under the line', () => {
    const line = { x: PANEL.x, y: PANEL.y, w: PANEL.w, h: CAP_LINE_PX }
    const meets = (b: { x: number; y: number; w: number; h: number }) => b.x < line.x + line.w && line.x < b.x + b.w && b.y < line.y + line.h && line.y < b.y + b.h
    for (const narrow of [PANEL, { ...PANEL, w: 130 }, { ...PANEL, w: 130, h: 70 }]) {
      const hs = handlesOf(narrow, { ...CELL, w: narrow.w }, size(), false)
      expect(hs.filter((h) => h.id.startsWith('top')).length, 'the case is vacuous: no top handle').toBeGreaterThan(0)
      for (const h of hs.filter((x) => x.id.startsWith('top'))) expect(h.box.y + h.box.h, h.id).toBeLessThanOrEqual(narrow.y)
      for (const h of hs.filter((x) => x.id === 'left' || x.id === 'right')) expect(h.box.y, h.id).toBeGreaterThanOrEqual(narrow.y + CAP_LINE_PX)
      for (const h of hs.filter((x) => !x.id.startsWith('bottom'))) expect(meets(h.box), `${h.id} lies over the cap's line`).toBe(false)
    }
    // At the top of its region there is no room above: a strip's fixed top handle and a sideways-only top corner are
    // not drawn (the bottom ones say the same), rather than be pushed down over the buttons.
    const top = { x: 300, y: 0, w: 400, h: 300 }
    expect(ids(handlesOf(top, top, size({ strip: true, top: false, bottom: false, twelfths: null }), false, { w: 1000, h: 600 }))).toEqual(['bottom', 'bottom-left', 'bottom-right', 'left', 'right'])
    expect(ids(handlesOf(top, top, size({ top: false }), false, { w: 1000, h: 600 }))).toEqual(['bottom', 'bottom-left', 'bottom-right', 'left', 'right'])
    // Outside edit mode there is no cap: a handle is centred on the gap, all round.
    const lv = handlesOf(PANEL, CELL, size(), true).find((h) => h.id === 'top')!
    expect(lv.box.y + lv.box.h / 2).toBe(PANEL.y - BOARD_GAP_PX / 2)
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
    expect(ids(handlesOf(PANEL, CELL, size({ left: false, top: false }), false))).toEqual(['bottom', 'bottom-left', 'bottom-right', 'right'])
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
    // A strip whose height is set: against its usual height.
    expect(readoutOf({ size: size({ twelfths: null, tall: 1.3 }), across: null }, 'Card', name, { x: false, y: true })).toBe('height 130 %')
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

  it('a strip whose height is set is said against its usual height; a step the engine refuses reads as off', () => {
    const at = (tall: number, side: 'top' | 'bottom') => {
      const heighten = vi.fn()
      const resize = vi.fn((_k: string, by: Record<string, number>) => (tall + ((by.bottom ?? 0) - (by.top ?? 0)) / 10 <= 2 ? { size: size(), across: null } : null))
      const a = api(12, 4, { heighten, resize, sizeOf: () => size({ left: false, right: false, top: side === 'top', bottom: side === 'bottom', twelfths: null, tall }) } as unknown as Partial<BoardEditApi>)
      render(<BoardSizeDialog api={a.a} at={AT} panel="k" name="Card" gear={false} onClose={() => {}} />)
      const [said, taller, shorter] = [document.querySelector('[data-size-height]')!.textContent, screen.getByRole('button', { name: 'Taller' }), screen.getByRole('button', { name: 'Shorter' })]
      const off = [taller, shorter].map((b) => b.getAttribute('aria-disabled'))
      fireEvent.click(taller)
      fireEvent.click(shorter)
      cleanup()
      return { said, off, asked: heighten.mock.calls.map((c) => c[1]) }
    }
    for (const side of ['top', 'bottom'] as const) {
      expect(at(1.3, side)).toEqual({ said: '130 % of its usual height', off: [null, null], asked: [1, -1] })
      expect(at(2, side)).toEqual({ said: '200 % of its usual height', off: ['true', null], asked: [1, -1] })
    }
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

// ── OUTSIDE EDIT MODE ────────────────────────────────────────────────────────────────────────────────────────────

const CATALOG = boardCatalog([...SHARED_SPECS, ...SENDER_SPECS, { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true, permanent: true }])
const board = (): Board => {
  const res = coerceBoard(
    {
      v: 1,
      id: 'mine',
      name: 'Mine',
      frame: 'ft',
      head: { xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }] } },
      layouts: { xs: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: F1 }] }, { x: 1, y: 0, items: [{ widget: F2 }, { widget: S1 }] }] } },
    },
    CATALOG,
    { home: 'ft' },
  )
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const strip = (
  <div className="cockpit-txstrip" data-testid="strip">
    <button type="button">Stop TX</button>
  </div>
)
const dock = (
  <div className="cockpit-txdock" data-testid="dock">
    <button type="button">Tx1</button>
  </div>
)
const frame = () => (
  <BoardFrame
    frame="ft"
    strip={strip}
    dock={dock}
    board={board()}
    catalog={CATALOG}
    renderWidget={({ item }) => (
      <BoardPane item={item} title={`T-${item.key}`} actions={<button type="button">act-{item.key}</button>}>
        <button type="button">row of {item.key}</button>
      </BoardPane>
    )}
  />
)

describe('a board of the operator’s own, outside edit mode', () => {
  function live(over: Partial<PanelGestures> = {}) {
    const move = vi.fn((_s: unknown, _t: unknown, _a: unknown, _dry?: boolean) => true)
    const sayPaused = vi.fn()
    const g: PanelGestures = { place: 'ft', paused: false, nameOf: (w) => `<${w}>`, move, resize: () => null, sizeOf: () => size(), sayPaused, ...over }
    return { g, move, sayPaused, applied: () => move.mock.calls.filter((c) => c[3] !== true) }
  }
  const canvas = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-canvas')!
  const head = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-head')!
  const title = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`.board-widget[data-item="${key}"] .pane-head`)!
  const pointer = (type: string, x: number, y: number) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, buttons: 1 })))

  it('a stock board, and any board with nothing offered, is drawn exactly as ever: no mark, no handler’s trace, no handle', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    const plain = container.innerHTML
    expect(canvas(container).hasAttribute('data-board-live') || canvas(container).hasAttribute('data-edit-tier')).toBe(false)
    const { g } = live()
    act(() => setLiveGestures('ft', g))
    expect(canvas(container).hasAttribute('data-board-live')).toBe(true)
    act(() => setLiveGestures('ft', null))
    expect(container.innerHTML).toBe(plain)
    // Another place's gestures are not this frame's.
    act(() => setLiveGestures('cw', g))
    expect(container.innerHTML).toBe(plain)
  })

  it('offered, the CANVAS says where it is and the head does not; nothing of the strip or the dock changes, no cap is drawn, and no widget is inert', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container, getByTestId } = render(frame())
    const [stripWas, dockWas] = [getByTestId('strip').outerHTML, getByTestId('dock').outerHTML]
    act(() => setLiveGestures('ft', live().g))
    expect([canvas(container).dataset.editTier, canvas(container).hasAttribute('data-board-live')]).toEqual(['lg', true])
    expect([head(container).hasAttribute('data-edit-tier'), head(container).hasAttribute('data-board-live')]).toEqual([false, false])
    expect([getByTestId('strip').outerHTML, getByTestId('dock').outerHTML]).toEqual([stripWas, dockWas])
    expect(container.querySelector('.board-edit-cap, .board-edit-guide, [inert]')).toBeNull()
    expect(container.querySelector('.board-frame')!.hasAttribute('data-board-editing')).toBe(false)
  })

  it('a move begins from a panel’s title bar past a few pixels, and from nothing else: not a control in the bar, not the panel’s content, not the head', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    const { g, move } = live()
    act(() => setLiveGestures('ft', g))
    const main = container.querySelector<HTMLElement>('.board-frame')!
    const drags = () => main.hasAttribute('data-board-dragging')
    // The title bar: a press alone is a click, and a slip under the threshold is nothing.
    fireEvent.pointerDown(title(container, F1), { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 103, 100)
    expect(drags()).toBe(false)
    pointer('pointermove', 140, 100)
    expect(drags()).toBe(true)
    pointer('pointerup', 140, 100)
    expect(drags()).toBe(false)
    // A control in the bar is that control's.
    fireEvent.pointerDown(title(container, F1).querySelector('button')!, { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 100)
    expect(drags(), 'a press on a title bar’s button carried the panel').toBe(false)
    pointer('pointerup', 160, 100)
    // The panel's own content is the panel's.
    fireEvent.pointerDown(container.querySelector(`.board-widget[data-item="${F1}"] .pane-body button`)!, { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 100)
    expect(drags(), 'a press in a panel’s content carried the panel').toBe(false)
    pointer('pointerup', 160, 100)
    // Not the right button.
    fireEvent.pointerDown(title(container, F1), { button: 2, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 100)
    expect(drags()).toBe(false)
    pointer('pointerup', 160, 100)
    expect(move.mock.calls.filter((c) => c[3] !== true), 'something was asked of the board').toEqual([])
  })

  it('on the air a press on a title bar carries nothing and says why', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    const { g, sayPaused } = live({ paused: true })
    act(() => setLiveGestures('ft', g))
    fireEvent.pointerDown(title(container, F1), { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 100)
    expect([container.querySelector('.board-frame')!.hasAttribute('data-board-dragging'), sayPaused.mock.calls.length]).toEqual([false, 1])
    pointer('pointerup', 160, 100)
  })

  it('a transmission that begins under a carried panel ends the drag at once', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    const { g, applied } = live()
    act(() => setLiveGestures('ft', g))
    const main = container.querySelector<HTMLElement>('.board-frame')!
    fireEvent.pointerDown(title(container, F1), { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 100)
    expect(main.hasAttribute('data-board-dragging')).toBe(true)
    act(() => setLiveGestures('ft', { ...g, paused: true }))
    expect(main.hasAttribute('data-board-dragging')).toBe(false)
    pointer('pointerup', 160, 100)
    expect(applied()).toEqual([])
  })

  it('the panel under the pointer or the keyboard gets thin handles in the canvas; the head’s panels get none; they go when the pointer leaves', () => {
    document.documentElement.dataset.viewport = 'lg'
    const was = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) }
    }
    try {
      const { container } = render(frame())
      act(() => setLiveGestures('ft', live().g))
      const handles = () => [...container.querySelectorAll<HTMLElement>('.board-edit-handle')]
      expect(handles()).toEqual([])
      fireEvent.pointerOver(container.querySelector(`.board-widget[data-item="${F2}"] .pane-body`)!)
      expect(handles().length).toBeGreaterThanOrEqual(4)
      expect(handles().every((h) => h.dataset.handleOf === F2 && h.hasAttribute('data-live') && h.parentElement === canvas(container))).toBe(true)
      fireEvent.pointerOver(container.querySelector(`.board-widget[data-item="line"]`)!)
      expect(container.querySelector('.board-head .board-edit-handle'), 'a handle above the transmit strip, outside edit mode').toBeNull()
      fireEvent.pointerLeave(canvas(container))
      expect(handles()).toEqual([])
      fireEvent.focus(container.querySelector(`.board-widget[data-item="${F1}"] .pane-body button`)!)
      expect(handles().every((h) => h.dataset.handleOf === F1) && handles().length > 0).toBe(true)
      // Paused: quiet.
      act(() => setLiveGestures('ft', live({ paused: true }).g))
      expect(handles()).toEqual([])
    } finally {
      HTMLElement.prototype.getBoundingClientRect = was
    }
  })

  it('an edge dragged INTO the neighbour keeps its handle: the pointer passing over the next panel does not take the drag away, and the release changes the board', () => {
    document.documentElement.dataset.viewport = 'lg'
    const was = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) }
    }
    try {
      const { container } = render(frame())
      const resize = vi.fn((_k: string, by: Record<string, number>, _at: BoardEditAt, _opts?: { line?: boolean; dry?: boolean }): ResizeOutcome | null => ({ size: size({ units: 8 + (by.right ?? 0) }), across: null }))
      act(() => setLiveGestures('ft', live({ resize }).g))
      fireEvent.pointerOver(container.querySelector(`.board-widget[data-item="${F1}"] .pane-body`)!)
      const right = container.querySelector<HTMLElement>(`.board-edit-handle[data-handle-of="${F1}"][data-handle="right"]`)!
      expect(right, 'the case is vacuous: no right handle').not.toBeNull()
      fireEvent.pointerDown(right, { button: 0, clientX: 100, clientY: 100 })
      pointer('pointermove', 400, 100)
      // Every "make this panel bigger" drag passes over the neighbour on its way.
      fireEvent.pointerOver(container.querySelector(`.board-widget[data-item="${F2}"] .pane-body`)!)
      expect(right.isConnected, 'the handle in flight went when the pointer passed over the neighbour').toBe(true)
      expect(container.querySelector(`.board-edit-handle[data-handle-of="${F2}"]`), 'the neighbour took the handles mid-drag').toBeNull()
      pointer('pointerup', 400, 100)
      expect(resize.mock.calls.filter((c) => c[3]?.dry !== true).map((c) => c[0]), 'the release changed nothing').toEqual([F1])
      // Once it is let go the pointer's panel takes the handles again.
      fireEvent.pointerOver(container.querySelector(`.board-widget[data-item="${F2}"] .pane-body`)!)
      expect(container.querySelector(`.board-edit-handle[data-handle-of="${F2}"]`)).not.toBeNull()
    } finally {
      HTMLElement.prototype.getBoundingClientRect = was
    }
  })

  it('a double-click on a title bar’s empty space asks for edit mode, of this place; on a control in it, or in a panel’s content, it asks for nothing', () => {
    document.documentElement.dataset.viewport = 'lg'
    const asked = vi.fn()
    onArrangeRequest(asked)
    const { container } = render(frame())
    fireEvent.doubleClick(title(container, F1).querySelector('button')!)
    fireEvent.doubleClick(container.querySelector(`.board-widget[data-item="${F1}"] .pane-body button`)!)
    expect(asked).not.toHaveBeenCalled()
    fireEvent.doubleClick(title(container, F1))
    expect(asked.mock.calls).toEqual([['ft']])
    // While the board is edited the caps are the title bars: no second request.
    act(() => setBoardEditApi({ frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w: string) => w, select: () => {}, remove: () => {}, widen: () => {}, heighten: () => {}, headFill: () => {}, undo: () => {}, redo: () => {}, arranging: () => {}, palette: { open: false, entries: [], close: () => {}, add: () => {}, find: () => {} }, optionsOf: () => [], setOption: () => {}, resize: () => null, sizeOf: () => null, move: () => false, announce: () => {} }))
    fireEvent.doubleClick(title(container, F1))
    expect(asked.mock.calls.length).toBe(1)
  })

  it('while a board is edited the gestures outside edit mode are gone: edit mode’s requests are the only ones', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    act(() => setLiveGestures('ft', live().g))
    expect(canvas(container).hasAttribute('data-board-live')).toBe(true)
    act(() => setBoardEditApi({ frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w: string) => w, select: () => {}, remove: () => {}, widen: () => {}, heighten: () => {}, headFill: () => {}, undo: () => {}, redo: () => {}, arranging: () => {}, palette: { open: false, entries: [], close: () => {}, add: () => {}, find: () => {} }, optionsOf: () => [], setOption: () => {}, resize: () => null, sizeOf: () => null, move: () => false, announce: () => {} }))
    expect(canvas(container).hasAttribute('data-board-live')).toBe(false)
    expect(container.querySelectorAll('.board-edit-cap').length).toBeGreaterThan(0)
  })

  it('F3 is not on this board (the fixture is what the tests above read)', () => {
    expect(JSON.stringify(board())).not.toContain(F3)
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
