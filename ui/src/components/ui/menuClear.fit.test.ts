// @vitest-environment jsdom
//
// THE FIT FINDS A MENU'S BUTTON, OR KEEPS IT CLEAR WITHOUT ONE (keepClearOfStops, menuClear.ts).
//
// The fit places a menu from the box of the button it hangs from, found through the menu's `aria-labelledby`. It used
// to skip, silently, a menu whose button had no width (a 0×0 anchor span) or that named no button (an
// `aria-labelledby={undefined}`), and three menus stood over Stop TX that way. Held here: a zero-size button is used as
// the point it is, and a menu whose button cannot be found (none named, or none in the page) is still moved off every
// stop control. jsdom lays nothing out, so the boxes are given by hand: the menu's own box follows the `translate` the
// fit writes on Radix's wrapper, as Chrome's does. That the real menus land clear in the real app is the real-Chrome
// probe's matter (`scripts/browser-probe --desktop menustop`, check 9).
import { afterEach, describe, expect, it } from 'vitest'
import { GAP, keepClearOfStops, type Rect } from './menuClear'

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect

function boxed(el: HTMLElement, at: () => DOMRect) {
  el.getBoundingClientRect = at
}

/** A menu (150×120, Radix's place below its button at 100,204) in its wrapper, a button at 100,200 of `size`, and
 *  Stop TX (96×32) at 100,250: in the menu's column, under where it opened. Window 1024×768 (jsdom's). */
function stage(opts: { size: number; named: boolean; gone?: boolean }) {
  const button = document.createElement('span')
  button.id = 'menu-button'
  boxed(button, () => rect(100, 200, opts.size, opts.size))
  if (!opts.gone) document.body.appendChild(button)
  const stop = document.createElement('button')
  stop.setAttribute('data-stop-control', 'stop-tx')
  boxed(stop, () => rect(100, 250, 96, 32))
  document.body.appendChild(stop)
  const wrapper = document.createElement('div')
  wrapper.setAttribute('data-radix-popper-content-wrapper', '')
  const menu = document.createElement('div')
  menu.dataset.side = 'bottom'
  if (opts.named) menu.setAttribute('aria-labelledby', 'menu-button')
  wrapper.appendChild(menu)
  document.body.appendChild(wrapper)
  const moved = () => {
    const [x, y] = (wrapper.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0)
    return [x, y ?? 0]
  }
  boxed(menu, () => {
    const [x, y] = moved()
    const h = menu.style.maxHeight ? Math.min(120, parseFloat(menu.style.maxHeight)) : 120
    return rect(100 + x, 204 + y, 150, h)
  })
  return { menu, stop: { left: 100, top: 250, right: 196, bottom: 282 } as Rect }
}

const meets = (a: DOMRect, s: Rect) => a.left < s.right + GAP && a.right > s.left - GAP && a.top < s.bottom + GAP && a.bottom > s.top - GAP

let release: (() => void) | null = null
afterEach(() => {
  release?.()
  release = null
  document.body.innerHTML = ''
})

describe('the fit keeps a menu clear of Stop TX however its button is drawn', () => {
  it('the stage is a menu over Stop TX until the fit moves it (the control)', () => {
    const { menu, stop } = stage({ size: 20, named: true })
    expect(meets(menu.getBoundingClientRect(), stop)).toBe(true)
    release = keepClearOfStops(menu)
    expect(meets(menu.getBoundingClientRect(), stop)).toBe(false)
  })

  it('a button of no size (a 0×0 anchor span) is the point the menu is placed from', () => {
    const { menu, stop } = stage({ size: 0, named: true })
    release = keepClearOfStops(menu)
    const at = menu.getBoundingClientRect()
    expect(meets(at, stop)).toBe(false)
    expect(at.height, 'whole, not capped').toBe(120)
  })

  it('a menu that names no button (aria-labelledby cleared) is still moved off Stop TX', () => {
    const { menu, stop } = stage({ size: 20, named: false })
    release = keepClearOfStops(menu)
    expect(meets(menu.getBoundingClientRect(), stop)).toBe(false)
  })

  it('a menu whose button is no longer in the page is still moved off Stop TX', () => {
    const { menu, stop } = stage({ size: 0, named: true, gone: true })
    release = keepClearOfStops(menu)
    expect(meets(menu.getBoundingClientRect(), stop)).toBe(false)
  })

  it('a menu clear of every stop control is left where Radix put it, button or none', () => {
    for (const named of [true, false]) {
      const { menu } = stage({ size: 0, named })
      document.querySelector('[data-stop-control]')!.remove()
      release = keepClearOfStops(menu)
      expect(menu.parentElement!.style.translate).toBe('')
      expect(menu.style.maxHeight).toBe('')
      release()
      release = null
      document.body.innerHTML = ''
    }
  })
})
