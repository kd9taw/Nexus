// @vitest-environment jsdom
// A MENU MOVED OFF ITS BUTTON'S COLUMN POINTS BACK AT ITS BUTTON (menuClear.ts, its header).
//
// Two halves. `pointerTo` is the decision, on boxes: where the pointer stands on the menu's edge, the way it points,
// and when there is none. `keepClearOfStops` draws it; jsdom lays nothing out, so the menu here is given its boxes
// (Radix's wrapper, moved by the `translate` the fit writes), and what is held is that the pointer is drawn for a
// menu the fit moved across, is drawn again when the menu is fitted again, and never moves on its own. Where the real
// band menu's pointer lands in the real app is the real-Chrome probe's (`scripts/browser-probe --desktop menustop`).
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../stopControl', () => ({
  STOP_CONTROL: '[data-stop-control]',
  visibleBox: (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
  },
}))

import { EDGE, GAP, clearOfStops, keepClearOfStops, pointerBox, pointerTo, type Placing, type Pointer, type Rect } from './menuClear'

const box = (left: number, top: number, width: number, height: number): Rect => ({ left, top, right: left + width, bottom: top + height })
const WIN = { width: 1366, height: 768 }
const SIZE = { length: 8, half: 5.6, inset: 16 }
/** FT at 1366×768: the band pill, its menu as Radix stands it, and Stop TX in the TX strip under the pill. */
const PILL = box(122, 93, 152, 32)
const STOP = box(290, 307, 96, 32)
const BAND: Placing = { side: 'bottom', trigger: PILL, left: 122, width: 328, height: 420, offset: 4, top: 0, stops: [STOP], win: WIN, floor: 78, least: 56 }
const placed = (p: Placing): Rect => {
  const at = clearOfStops(p)
  return box(at.left, at.top, p.width, at.height)
}
const centre = (r: Rect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })
/** How far `to` is from the line the pointer points along, px, and whether it lies ahead of the pointer. */
const aim = (at: Pointer, to: { x: number; y: number }) => {
  const dx = to.x - at.x
  const dy = to.y - at.y
  return { off: Math.abs(dx * Math.sin(at.angle) - dy * Math.cos(at.angle)), ahead: dx * Math.cos(at.angle) + dy * Math.sin(at.angle) > 0 }
}
const meets = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
const onEdge = (at: Pointer, m: Rect) =>
  ((Math.abs(at.x - m.left) < 0.01 || Math.abs(at.x - m.right) < 0.01) && at.y >= m.top && at.y <= m.bottom) ||
  ((Math.abs(at.y - m.top) < 0.01 || Math.abs(at.y - m.bottom) < 0.01) && at.x >= m.left && at.x <= m.right)

describe('where the pointer of a moved menu stands', () => {
  it('the FT band menu at 1366×768, moved off its pill, points at the centre of the pill from its near edge', () => {
    const menu = placed(BAND)
    expect(menu.left).toBe(390)
    const at = pointerTo({ side: 'bottom', menu, trigger: PILL, stops: [STOP], ...SIZE })!
    expect(at).not.toBeNull()
    // On the edge that faces the pill (its left), near the top, where the pill is.
    expect(at.x).toBeCloseTo(390, 5)
    expect(at.y).toBeGreaterThan(menu.top)
    expect(at.y).toBeLessThan(menu.top + 2 * SIZE.inset)
    const a = aim(at, centre(PILL))
    expect(a.off, 'aimed at the centre of the button, within a px').toBeLessThan(1)
    expect(a.ahead).toBe(true)
  })

  it("a menu on its own button's column has none: where Radix put it, shifted along its button, or capped there", () => {
    expect(pointerTo({ side: 'bottom', menu: placed({ ...BAND, stops: [] }), trigger: PILL, stops: [], ...SIZE })).toBeNull()
    // Shifted past the stop but still standing on its button.
    expect(pointerTo({ side: 'bottom', menu: box(270, 129, 328, 420), trigger: PILL, stops: [], ...SIZE })).toBeNull()
    const capped = placed({ ...BAND, height: 700 })
    expect(capped.left).toBe(122)
    expect(pointerTo({ side: 'bottom', menu: capped, trigger: PILL, stops: [STOP], ...SIZE })).toBeNull()
  })

  it('a submenu has none, and neither has a menu whose button is nearer than the pointer is long', () => {
    expect(pointerTo({ side: 'right', menu: box(390, 129, 200, 120), trigger: PILL, stops: [], ...SIZE })).toBeNull()
    expect(pointerTo({ side: 'bottom', menu: box(PILL.right + 2, 129, 328, 420), trigger: box(122, 93, 152, 60), stops: [], ...SIZE })).toBeNull()
  })

  it('is dropped where it would come within the gap of a stop control', () => {
    const menu = placed(BAND)
    const at = pointerTo({ side: 'bottom', menu, trigger: PILL, stops: [], ...SIZE })!
    const drawn = pointerBox(at, SIZE.length, SIZE.half)
    // A stop standing where the pointer is drawn, and one that only comes within the gap of it.
    expect(pointerTo({ side: 'bottom', menu, trigger: PILL, stops: [box(drawn.left - 20, drawn.top - 4, 24, 20)], ...SIZE })).toBeNull()
    expect(pointerTo({ side: 'bottom', menu, trigger: PILL, stops: [box(drawn.left - 40 - GAP + 1, drawn.top, 40, 20)], ...SIZE })).toBeNull()
    expect(pointerTo({ side: 'bottom', menu, trigger: PILL, stops: [box(drawn.left - 40 - GAP - 1, drawn.top, 40, 20)], ...SIZE })).not.toBeNull()
  })

  it('wherever the button, the stops and the window put the menu: on its edge, at its button, off every stop', () => {
    // The walk of menuClear.test.ts, kept to menus above or below their button; every placing the fit can come to.
    let n = 12345
    const rnd = (max: number) => {
      n = (n * 1103515245 + 12345) & 0x7fffffff
      return n % max
    }
    let drawn = 0
    for (let k = 0; k < 6000; k++) {
      const win = { width: 500 + rnd(2100), height: 400 + rnd(1100) }
      const trigger = box(EDGE + rnd(win.width - 200), EDGE + rnd(win.height - 60), 40 + rnd(140), 24 + rnd(12))
      const width = 120 + rnd(260)
      const side = (['bottom', 'top'] as const)[rnd(2)]
      const left = Math.max(EDGE, Math.min(win.width - EDGE - width, trigger.left))
      const stops = Array.from({ length: 1 + rnd(3) }, () => box(rnd(win.width - 100), rnd(win.height - 40), 60 + rnd(60), 24 + rnd(16)))
      const p: Placing = { side, trigger, left, width, height: 40 + rnd(600), offset: 4, top: trigger.top - 4, stops, win, floor: 78, least: 56 }
      const menu = placed(p)
      const at = pointerTo({ side, menu, trigger, stops, ...SIZE })
      const own = menu.left < trigger.right && menu.right > trigger.left
      const say = `case ${k}: ${JSON.stringify({ p, menu, at })}`
      if (own) expect(at, say).toBeNull()
      if (!at) continue
      drawn++
      expect(onEdge(at, menu), say).toBe(true)
      const a = aim(at, centre(trigger))
      expect(a.off, say).toBeLessThan(1)
      expect(a.ahead, say).toBe(true)
      const b = pointerBox(at, SIZE.length, SIZE.half)
      for (const s of stops) expect(meets(b, box(s.left - GAP, s.top - GAP, s.right - s.left + 2 * GAP, s.bottom - s.top + 2 * GAP)), say).toBe(false)
      expect(meets(b, trigger), say).toBe(false)
    }
    // The walk does reach moved menus: a walk that drew none would hold nothing.
    expect(drawn).toBeGreaterThan(50)
  })
})

describe('the pointer as the fit draws it', () => {
  const rect = (r: Rect) => ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r }) as DOMRect
  const at = (el: HTMLElement, r: () => Rect) => {
    el.getBoundingClientRect = () => rect(r())
  }

  /** The band menu of FT at 1366×768 as Radix stands it: its wrapper, moved by whatever `translate` it carries. */
  function mount() {
    Object.defineProperty(window, 'innerWidth', { value: WIN.width, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: WIN.height, configurable: true })
    const pill = document.createElement('button')
    pill.id = 'pill'
    at(pill, () => PILL)
    const stop = document.createElement('button')
    stop.setAttribute('data-stop-control', 'stop-tx')
    at(stop, () => STOP)
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-radix-popper-content-wrapper', '')
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-labelledby', 'pill')
    menu.dataset.side = 'bottom'
    wrapper.append(menu)
    document.body.append(pill, stop, wrapper)
    const moved = () => {
      const [x = 0, y = 0] = wrapper.style.translate.split(' ').map((v) => parseFloat(v) || 0)
      return box(122 + x, 129 + y, 328, 420)
    }
    at(menu, moved)
    at(wrapper, moved)
    return { pill, stop, wrapper, menu }
  }
  /** The pointer's line, read back from what was drawn: its foot's place in the window and its turn. */
  const read = (wrapper: HTMLElement, ptr: HTMLElement): Pointer => {
    const home = wrapper.getBoundingClientRect()
    return { x: home.left + parseFloat(ptr.style.left), y: home.top + parseFloat(ptr.style.top) + parseFloat(ptr.style.height) / 2, angle: parseFloat(ptr.style.rotate) }
  }

  afterEach(() => {
    document.body.replaceChildren()
  })

  it("a menu the fit moved off its button carries one pointer, aimed at the button's centre, off the stop", () => {
    const { wrapper, menu, pill, stop } = mount()
    const release = keepClearOfStops(menu)
    expect(menu.getBoundingClientRect().left, 'the fit moved the menu past Stop TX').toBe(390)
    const ptrs = wrapper.querySelectorAll<HTMLElement>('.ui-menu-pointer')
    expect(ptrs.length).toBe(1)
    const ptr = ptrs[0]
    // Beside the menu in Radix's wrapper, not inside the menu: a capped menu's scroll never cuts it.
    expect(menu.contains(ptr)).toBe(false)
    expect(ptr.getAttribute('aria-hidden')).toBe('true')
    const line = read(wrapper, ptr)
    const a = aim(line, centre(pill.getBoundingClientRect()))
    expect(a.off, 'aimed at the centre of the button, within a px').toBeLessThan(1)
    expect(a.ahead).toBe(true)
    expect(meets(pointerBox(line, parseFloat(ptr.style.width), parseFloat(ptr.style.height) / 2), stop.getBoundingClientRect())).toBe(false)
    release()
    expect(wrapper.querySelector('.ui-menu-pointer'), 'the pointer goes with the fit').toBeNull()
  })

  it('is not drawn where it would come within the gap of a stop control: the fit hands the pointer every stop', () => {
    const { wrapper, menu, pill } = mount()
    const release = keepClearOfStops(menu)
    const ptr = wrapper.querySelector<HTMLElement>('.ui-menu-pointer')!
    const drawn = pointerBox(read(wrapper, ptr), parseFloat(ptr.style.width), parseFloat(ptr.style.height) / 2)
    // A second stop control, level with the pointer and GAP-close to it on the pill's side, wholly off the moved
    // menu's column: the menu stands where it stood, and only the pointer's own stop guard can see this stop.
    const near = box(drawn.left - GAP + 1 - 20, drawn.top, 20, drawn.bottom - drawn.top)
    expect(near.right + GAP, 'the stop leaves the moved menu where it was').toBeLessThanOrEqual(390)
    expect(meets(near, pill.getBoundingClientRect()), 'the stop is not on the pill').toBe(false)
    const second = document.createElement('button')
    second.setAttribute('data-stop-control', 'stop-tx-2')
    at(second, () => near)
    document.body.append(second)
    window.dispatchEvent(new Event('resize'))
    expect(menu.getBoundingClientRect().left, 'the menu still stands beside its button').toBe(390)
    expect(wrapper.querySelector('.ui-menu-pointer'), 'no pointer within the gap of a stop').toBeNull()
    // Taken away again, the pointer comes back: the stop, nothing else, removed it.
    second.remove()
    window.dispatchEvent(new Event('resize'))
    expect(wrapper.querySelectorAll('.ui-menu-pointer').length).toBe(1)
    release()
  })

  it('never moves on its own: no animation and no transition, whatever the motion setting', () => {
    const { wrapper, menu } = mount()
    for (const motion of ['', 'reduce']) {
      document.documentElement.dataset.motion = motion
      const release = keepClearOfStops(menu)
      const ptr = wrapper.querySelector<HTMLElement>('.ui-menu-pointer')!
      expect(ptr.style.animation).toBe('none')
      expect(ptr.style.transition).toBe('none')
      release()
      wrapper.style.translate = ''
      menu.removeAttribute('style')
    }
    delete document.documentElement.dataset.motion
  })

  it('is drawn again when the menu is fitted again, and goes when the menu is back on its button', () => {
    const { wrapper, menu, pill, stop } = mount()
    const release = keepClearOfStops(menu)
    const first = wrapper.querySelector<HTMLElement>('.ui-menu-pointer')!.getAttribute('style')
    // The pill moves (the window was resized): the same pointer, aimed at where the pill is now.
    at(pill, () => box(60, 93, 152, 32))
    window.dispatchEvent(new Event('resize'))
    const ptrs = wrapper.querySelectorAll<HTMLElement>('.ui-menu-pointer')
    expect(ptrs.length).toBe(1)
    expect(ptrs[0].getAttribute('style')).not.toBe(first)
    expect(aim(read(wrapper, ptrs[0]), centre(pill.getBoundingClientRect())).off).toBeLessThan(1)
    // Stop TX goes from under the pill: the menu is back on its own column, with no pointer.
    stop.remove()
    window.dispatchEvent(new Event('resize'))
    expect(menu.getBoundingClientRect().left).toBe(122)
    expect(wrapper.querySelector('.ui-menu-pointer')).toBeNull()
    release()
  })

  it("a menu the fit left on its button's column has none", () => {
    const { wrapper, menu, stop } = mount()
    stop.remove()
    const release = keepClearOfStops(menu)
    expect(wrapper.style.translate).toBe('')
    expect(wrapper.querySelector('.ui-menu-pointer')).toBeNull()
    release()
  })
})
