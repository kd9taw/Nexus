// @vitest-environment jsdom
//
// THE AREAS' QUICK LISTS (shell/AreaMenu): an area with more than one section opens a list of them,
// so every section is one move from every screen.
//
// Held here, on the REAL bars as App draws them: how a list opens (the pointer resting, ↓, a long
// press) and closes (the pointer leaving its area stays only while it heads into the list, and a list
// put away from outside gives focus back to its area); that a press landing just as the pointer opened
// a list is not taken; that the pointer's opening leaves keyboard focus and typed keys alone; that Esc is
// never swallowed (it is the cockpits' stop); that the list is the second row's sections, in its order,
// with what Features switches off left out; that an item's press is the section button's and nothing
// else; and where the list is placed (`placeAreaMenu`, pure). That it lies over no transmit button and
// leaves Stop TX on top is real Chrome's to hold (scripts/browser-probe --desktop shell).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { ALL_ON, ChromeBars } from './chrome.testkit'
import { HOVER_CLICK_MS, HOVER_CLOSE_MS, HOVER_OPEN_MS, LONG_PRESS_MS, aimsAt, placeAreaMenu } from './AreaMenu'
import type { View } from '../features/registry'
import { EN } from '../i18n'

beforeEach(() => {
  vi.useFakeTimers()
  // No area has been visited: each opens on its home section.
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function bars(view: View, over: Record<string, unknown> = {}) {
  const onSelect = vi.fn()
  const onDigitalMode = vi.fn()
  const onHaltTx = vi.fn()
  const r = render(
    <>
      <input aria-label="a field of the screen" />
      <ChromeBars view={view} onSelect={onSelect} onDigitalMode={onDigitalMode} onHaltTx={onHaltTx} {...over} />
    </>,
  )
  const c = r.container
  return {
    c,
    onSelect,
    onDigitalMode,
    onHaltTx,
    field: c.querySelector('input') as HTMLInputElement,
    area: (id: string) => c.querySelector(`.shell-areas > .shell-area[data-area="${id}"]`) as HTMLButtonElement,
    menu: () => c.querySelector('.shell-areas > .shell-area-menu[role="menu"]') as HTMLElement | null,
    items: () => [...c.querySelectorAll<HTMLButtonElement>('.shell-area-menu [role="menuitem"]')],
    // The row's section buttons (the Club Board button beside Contest opens a window, not a section).
    row: () => [...c.querySelectorAll<HTMLButtonElement>('.shell-sections > .shell-section[data-section]')],
  }
}
const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const rest = (el: Element, ms = HOVER_OPEN_MS) => {
  fireEvent.pointerEnter(el, { pointerType: 'mouse' })
  tick(ms)
}

/** A bar laid out as a window would draw it (jsdom draws nothing): Operate at x 0–90 and Hunt at 100–190,
 *  30 px tall, and the open list hanging under the bar at y 40–200 from x 0 to 400. */
function laidOut() {
  const boxes: Record<string, [number, number, number, number]> = { operate: [0, 0, 90, 30], hunt: [100, 0, 190, 30] }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [left, top, right, bottom] = this.matches('.shell-area-menu') ? [0, 40, 400, 200] : (boxes[(this as HTMLElement).dataset?.area ?? ''] ?? [0, 0, 0, 0])
    return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) } as DOMRect
  })
}
const mouse = (x: number, y: number) => ({ pointerType: 'mouse', clientX: x, clientY: y })
/** A move of the pointer anywhere in the window (what a pointer heading for the list is followed by). */
const moveTo = (x: number, y: number) => act(() => void window.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y })))

describe('which areas have a list', () => {
  it('the areas with more than one section do; Conditions, Networks and Settings do not', () => {
    const b = bars('logbook')
    for (const id of ['operate', 'hunt', 'log', 'events', 'station']) expect(b.area(id).getAttribute('aria-haspopup'), id).toBe('menu')
    for (const id of ['conditions', 'networks', 'settings']) {
      expect(b.area(id).getAttribute('aria-haspopup'), id).toBeNull()
      rest(b.area(id))
      fireEvent.keyDown(b.area(id), { key: 'ArrowDown' })
      expect(b.menu(), id).toBeNull()
    }
  })

  it('an area left with one section by Features has no list: there is nothing to choose', () => {
    const b = bars('logbook', { enabled: { ...ALL_ON, program: false, card: false } })
    expect(b.area('station').getAttribute('aria-haspopup')).toBeNull()
    rest(b.area('station'))
    expect(b.menu()).toBeNull()
  })
})

describe('the pointer', () => {
  it('opens the list after resting on the area, not before, and moves no keyboard focus', () => {
    const b = bars('logbook')
    b.field.focus()
    fireEvent.pointerEnter(b.area('operate'), { pointerType: 'mouse' })
    tick(HOVER_OPEN_MS - 10)
    expect(b.menu()).toBeNull()
    tick(10)
    expect(b.menu()).not.toBeNull()
    expect(b.area('operate').getAttribute('aria-expanded')).toBe('true')
    expect(b.area('operate').getAttribute('aria-controls')).toBe(b.menu()!.id)
    expect(document.activeElement).toBe(b.field)
  })

  it('a pointer that only passes over an area opens nothing', () => {
    const b = bars('logbook')
    fireEvent.pointerEnter(b.area('operate'), { pointerType: 'mouse' })
    tick(HOVER_OPEN_MS - 50)
    fireEvent.pointerLeave(b.area('operate'), { pointerType: 'mouse' })
    tick(1000)
    expect(b.menu()).toBeNull()
  })

  it('takes no key: a key typed in a field while a list is open is not prevented, and Esc reaches the window', () => {
    const b = bars('cw')
    const heard: string[] = []
    const listen = (e: KeyboardEvent) => heard.push(e.key)
    window.addEventListener('keydown', listen)
    try {
      b.field.focus()
      rest(b.area('hunt'))
      expect(b.menu()).not.toBeNull()
      for (const key of ['k', 'ArrowDown', 'Enter', 'Escape']) expect(fireEvent.keyDown(b.field, { key }), key).toBe(true)
      expect(heard).toEqual(['k', 'ArrowDown', 'Enter', 'Escape'])
      // The list is the pointer's: keys typed elsewhere neither move it nor close it.
      expect(b.menu()).not.toBeNull()
      expect(document.activeElement).toBe(b.field)
    } finally {
      window.removeEventListener('keydown', listen)
    }
  })

  it('stays through the move from the area to the list, and closes a grace after the pointer has left both', () => {
    laidOut()
    const b = bars('logbook')
    rest(b.area('operate'))
    fireEvent.pointerMove(b.area('operate'), mouse(45, 25))
    fireEvent.pointerLeave(b.area('operate'), mouse(46, 31))
    moveTo(48, 36)
    tick(HOVER_CLOSE_MS - 20)
    expect(b.menu(), 'heading down into it').not.toBeNull()
    fireEvent.pointerEnter(b.menu()!, { pointerType: 'mouse' })
    tick(2000)
    expect(b.menu(), 'on the list').not.toBeNull()
    fireEvent.pointerLeave(b.menu()!, { pointerType: 'mouse' })
    tick(HOVER_CLOSE_MS - 20)
    expect(b.menu()).not.toBeNull()
    tick(20)
    expect(b.menu()).toBeNull()
    expect(b.area('operate').getAttribute('aria-expanded')).toBeNull()
  })

  it('leaving the area any way but into the list closes it at once: sideways, upward, turning away, or stopping short', () => {
    laidOut()
    const b = bars('logbook')
    const open = () => {
      rest(b.area('operate'))
      fireEvent.pointerMove(b.area('operate'), mouse(45, 15))
      expect(b.menu()).not.toBeNull()
    }
    open()
    // Along the bar, past every area: no grace.
    fireEvent.pointerLeave(b.area('operate'), mouse(91, 15))
    expect(b.menu(), 'sideways').toBeNull()
    open()
    fireEvent.pointerLeave(b.area('operate'), mouse(45, -1))
    expect(b.menu(), 'up, out of the window').toBeNull()
    // Down toward the list, then off to the side of it before reaching it.
    open()
    fireEvent.pointerLeave(b.area('operate'), mouse(45, 31))
    moveTo(46, 34)
    expect(b.menu(), 'still heading in').not.toBeNull()
    moveTo(395, 34)
    expect(b.menu(), 'turned away').toBeNull()
    // Heading in, and then not arriving.
    open()
    fireEvent.pointerLeave(b.area('operate'), mouse(45, 31))
    tick(HOVER_CLOSE_MS - 1)
    expect(b.menu()).not.toBeNull()
    tick(1)
    expect(b.menu(), 'stopped short').toBeNull()
  })

  it('resting on another area swaps the list; crossing one on the way down to the list does not', () => {
    laidOut()
    const b = bars('logbook')
    rest(b.area('operate'))
    fireEvent.pointerMove(b.area('operate'), mouse(80, 20))
    fireEvent.pointerLeave(b.area('operate'), mouse(91, 22))
    // Across Hunt, briefly, and onto Operate's list.
    fireEvent.pointerEnter(b.area('hunt'), mouse(101, 23))
    tick(40)
    fireEvent.pointerMove(b.area('hunt'), mouse(104, 28))
    fireEvent.pointerLeave(b.area('hunt'), mouse(106, 31))
    moveTo(108, 38)
    fireEvent.pointerEnter(b.menu()!, { pointerType: 'mouse' })
    tick(1000)
    expect(b.menu()!.getAttribute('aria-label')).toBe(EN['frame.sections.aria'].replace('{{area}}', 'Operate'))
    // Resting on Hunt swaps it.
    fireEvent.pointerLeave(b.menu()!, { pointerType: 'mouse' })
    rest(b.area('hunt'))
    expect(b.menu()!.getAttribute('aria-label')).toBe(EN['frame.sections.aria'].replace('{{area}}', 'Hunt'))
    expect(b.c.querySelectorAll('.shell-area-menu')).toHaveLength(1)
  })

  it('a press on the area itself still opens the section the area was left on, and puts the list away', () => {
    const b = bars('logbook')
    rest(b.area('operate'))
    fireEvent.click(b.area('operate'))
    expect(b.menu()).toBeNull()
    // Operate's home section is FT, which goes through the digital handler.
    expect(b.onDigitalMode).toHaveBeenCalledTimes(1)
    expect(b.onSelect).not.toHaveBeenCalled()
  })

  it('a press on an item within a quarter second of the pointer opening the list is not taken; after it, it is', () => {
    const b = bars('logbook')
    rest(b.area('operate'))
    const cw = () => b.items().find((i) => i.dataset.section === 'cw')!
    fireEvent.click(cw())
    tick(HOVER_CLICK_MS - 10)
    fireEvent.click(cw())
    expect(b.onSelect, 'a click meant for the screen the list arrived over').not.toHaveBeenCalled()
    expect(b.menu(), 'and the list is still there').not.toBeNull()
    tick(10)
    fireEvent.click(cw())
    expect(b.onSelect.mock.calls).toEqual([['cw']])
    expect(b.menu()).toBeNull()
    // A list the keyboard opened takes its press at once (Enter is the item's own press).
    b.area('hunt').focus()
    fireEvent.keyDown(b.area('hunt'), { key: 'ArrowDown' })
    fireEvent.click(b.items().find((i) => i.dataset.section === 'spots')!)
    expect(b.onSelect.mock.calls).toEqual([['cw'], ['spots']])
  })

  it('a press anywhere else puts the list away', () => {
    const b = bars('logbook')
    rest(b.area('operate'))
    fireEvent.pointerDown(b.field)
    expect(b.menu()).toBeNull()
  })
})

describe('the list is the row', () => {
  it.each([['log', 'logbook'], ['hunt', 'needed'], ['events', 'fieldDay'], ['station', 'memories'], ['operate', 'cw']] as [string, View][])(
    'the %s area lists exactly the sections its row shows, in the row’s order, with the row’s words and names',
    (id, view) => {
      const b = bars(view)
      const row = b.row().map((s) => [s.dataset.section, s.textContent, s.getAttribute('aria-label')])
      expect(row.length).toBeGreaterThan(1)
      rest(b.area(id))
      expect(b.items().map((i) => [i.dataset.section, i.querySelector('.shell-area-item-label')!.textContent, i.getAttribute('aria-label')])).toEqual(row)
      // The section on screen is marked as the row marks it.
      expect(b.items().filter((i) => i.getAttribute('aria-current') === 'page').map((i) => i.dataset.section)).toEqual([view])
    },
  )

  it('leaves out what Features switches off, as the row does', () => {
    const b = bars('needed', { enabled: { ...ALL_ON, dxped: false } })
    rest(b.area('hunt'))
    expect(b.items().map((i) => i.dataset.section)).toEqual(b.row().map((s) => s.dataset.section))
    expect(b.items().map((i) => i.dataset.section)).not.toContain('dxped')
  })

  it('marks the section a press on the area would open, on the list of an area that is not on screen', () => {
    const b = bars('logbook')
    rest(b.area('operate'))
    const marked = b.items().filter((i) => i.querySelector('.shell-area-item-mark'))
    expect(marked.map((i) => i.dataset.section)).toEqual(['operate'])
    expect(marked[0].querySelector('.shell-area-item-mark')!.textContent).toBe(EN['frame.areaMenu.last'])
    expect(marked[0].getAttribute('aria-description')).toBe(EN['frame.areaMenu.last'])
    expect(b.items().filter((i) => i.getAttribute('aria-current') === 'page')).toEqual([])
  })
})

describe('an item only navigates', () => {
  it('a voice or key cockpit and a non-operating section go through onSelect, a digital cockpit through onDigitalMode, each once, and the list closes', () => {
    const b = bars('logbook')
    const go = (area: string, section: string) => {
      rest(b.area(area))
      tick(HOVER_CLICK_MS)
      fireEvent.click(b.items().find((i) => i.dataset.section === section)!)
      expect(b.menu(), section).toBeNull()
    }
    go('operate', 'cw')
    expect(b.onSelect.mock.calls).toEqual([['cw']])
    go('hunt', 'spots')
    expect(b.onSelect.mock.calls).toEqual([['cw'], ['spots']])
    go('operate', 'rtty')
    expect(b.onDigitalMode).toHaveBeenCalledTimes(1)
    expect(b.onSelect).toHaveBeenCalledTimes(2)
    expect(b.onHaltTx).not.toHaveBeenCalled()
  })

  it('an open list changes nothing about the row’s transmit buttons, and Stop TX is the same press', () => {
    const b = bars('logbook')
    const four = () => [...b.c.querySelectorAll('.shell-row .op-controls > button')].map((x) => `${x.textContent}|${(x as HTMLButtonElement).disabled}`)
    const before = four()
    rest(b.area('log'))
    expect(four()).toEqual(before)
    fireEvent.click(b.c.querySelector('.shell-row [data-stop-control="stop-tx"]')!)
    expect(b.onHaltTx).toHaveBeenCalledTimes(1)
  })
})

describe('the keyboard', () => {
  it('↓ on a focused area opens its list on the section on screen; arrows, Home and End move; the page does not scroll', () => {
    const b = bars('awards')
    b.area('log').focus()
    expect(fireEvent.keyDown(b.area('log'), { key: 'ArrowDown' }), 'the key is the list’s').toBe(false)
    const sections = b.items().map((i) => i.dataset.section)
    expect(sections).toEqual(['logbook', 'awards', 'stats'])
    const at = () => (document.activeElement as HTMLElement).dataset.section
    expect(at()).toBe('awards')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(at()).toBe('stats')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(at()).toBe('logbook')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(at()).toBe('stats')
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(at()).toBe('logbook')
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(at()).toBe('stats')
  })

  it('on an area that is not on screen the list opens on its first section', () => {
    const b = bars('logbook')
    b.area('hunt').focus()
    fireEvent.keyDown(b.area('hunt'), { key: 'ArrowDown' })
    expect((document.activeElement as HTMLElement).dataset.section).toBe('needed')
  })

  it('Esc closes the list, puts focus back on the area, and is not swallowed: it still reaches the window', () => {
    const b = bars('cw')
    let heard = 0
    let prevented = false
    const listen = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        heard++
        prevented = e.defaultPrevented
      }
    }
    window.addEventListener('keydown', listen)
    try {
      b.area('operate').focus()
      fireEvent.keyDown(b.area('operate'), { key: 'ArrowDown' })
      expect(b.menu()).not.toBeNull()
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      expect(b.menu()).toBeNull()
      expect(document.activeElement).toBe(b.area('operate'))
      expect(heard).toBe(1)
      expect(prevented).toBe(false)
      // And from the area itself, with a list the pointer opened.
      rest(b.area('operate'))
      fireEvent.keyDown(b.area('operate'), { key: 'Escape' })
      expect(b.menu()).toBeNull()
      expect(heard).toBe(2)
    } finally {
      window.removeEventListener('keydown', listen)
    }
  })

  it('a list the keyboard opened does not close because the pointer left the area; Tab closes it', () => {
    const b = bars('logbook')
    b.area('log').focus()
    fireEvent.keyDown(b.area('log'), { key: 'ArrowDown' })
    fireEvent.pointerLeave(b.area('log'), { pointerType: 'mouse' })
    tick(2000)
    expect(b.menu()).not.toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(b.menu()).toBeNull()
  })

  it('a list the keyboard opened and something else put away gives focus back to its area, never to the body', () => {
    const b = bars('logbook')
    const open = () => {
      b.area('log').focus()
      fireEvent.keyDown(b.area('log'), { key: 'ArrowDown' })
      expect(b.menu()!.contains(document.activeElement)).toBe(true)
    }
    // A pointer passing over the list and off it.
    open()
    fireEvent.pointerEnter(b.menu()!, { pointerType: 'mouse' })
    fireEvent.pointerLeave(b.menu()!, { pointerType: 'mouse' })
    tick(HOVER_CLOSE_MS)
    expect(b.menu()).toBeNull()
    expect(document.activeElement, 'a passing pointer').toBe(b.area('log'))
    // A pointer resting on another area: its list replaces this one.
    open()
    rest(b.area('operate'))
    expect(b.menu()!.getAttribute('aria-label')).toBe(EN['frame.sections.aria'].replace('{{area}}', 'Operate'))
    expect(document.activeElement, 'another area’s list').toBe(b.area('log'))
    fireEvent.keyDown(b.area('log'), { key: 'Escape' })
    // The window changing size.
    open()
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(b.menu()).toBeNull()
    expect(document.activeElement, 'a resize').toBe(b.area('log'))
    // A list the pointer opened, with focus elsewhere: putting it away moves no focus.
    b.field.focus()
    rest(b.area('operate'))
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(b.menu()).toBeNull()
    expect(document.activeElement).toBe(b.field)
  })

  it('Enter on an item goes there (a button’s own press)', () => {
    const b = bars('logbook')
    b.area('log').focus()
    fireEvent.keyDown(b.area('log'), { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    fireEvent.click(document.activeElement!)
    expect(b.onSelect.mock.calls).toEqual([['stats']])
  })
})

describe('touch', () => {
  it('a long press opens the list, and the tap that ends it is not a press on the area', () => {
    const b = bars('logbook')
    fireEvent.pointerDown(b.area('operate'), { pointerType: 'touch' })
    tick(LONG_PRESS_MS - 20)
    expect(b.menu()).toBeNull()
    tick(20)
    expect(b.menu()).not.toBeNull()
    fireEvent.pointerUp(b.area('operate'), { pointerType: 'touch' })
    fireEvent.click(b.area('operate'))
    expect(b.menu(), 'still open').not.toBeNull()
    expect(b.onDigitalMode).not.toHaveBeenCalled()
    expect(b.onSelect).not.toHaveBeenCalled()
    fireEvent.click(b.items().find((i) => i.dataset.section === 'phone')!)
    expect(b.onSelect.mock.calls).toEqual([['phone']])
  })

  it('a tap is a press on the area, as ever, and a touch never opens a list by resting', () => {
    const b = bars('logbook')
    fireEvent.pointerEnter(b.area('operate'), { pointerType: 'touch' })
    fireEvent.pointerDown(b.area('operate'), { pointerType: 'touch' })
    tick(100)
    fireEvent.pointerUp(b.area('operate'), { pointerType: 'touch' })
    fireEvent.click(b.area('operate'))
    tick(2000)
    expect(b.menu()).toBeNull()
    expect(b.onDigitalMode).toHaveBeenCalledTimes(1)
  })
})

describe('aimsAt', () => {
  const list = { left: 0, top: 40, right: 400, bottom: 200 }
  it('is heading in when the move points between the list’s top corners, or has arrived', () => {
    expect(aimsAt({ x: 45, y: 25 }, { x: 46, y: 31 }, list)).toBe(true)
    expect(aimsAt({ x: 80, y: 20 }, { x: 91, y: 22 }, list), 'down and across').toBe(true)
    expect(aimsAt({ x: 45, y: 25 }, { x: 500, y: 300 }, list)).toBe(false)
    expect(aimsAt({ x: 45, y: 25 }, { x: 10, y: 50 }, list), 'inside it').toBe(true)
  })
  it('is not heading in when it moves along, away, past the list, or the list has no box', () => {
    expect(aimsAt({ x: 45, y: 15 }, { x: 91, y: 15 }, list)).toBe(false)
    expect(aimsAt({ x: 45, y: 15 }, { x: 45, y: -1 }, list)).toBe(false)
    expect(aimsAt({ x: 45, y: 25 }, { x: 395, y: 34 }, list)).toBe(false)
    expect(aimsAt({ x: 45, y: 25 }, { x: 2, y: 760 }, list), 'beyond it').toBe(false)
    expect(aimsAt({ x: 45, y: 25 }, { x: 46, y: 31 }, { left: 0, top: 0, right: 0, bottom: 0 })).toBe(false)
  })
})

describe('placeAreaMenu', () => {
  const anchor = (left: number) => ({ left, right: left + 60, top: 8, bottom: 38 })
  const tx = { left: 1100, right: 1356, top: 45, bottom: 77 }

  it('hangs under the bar at its area’s left edge', () => {
    expect(placeAreaMenu(anchor(200), 180, 120, 44, 78, tx, 1366)).toEqual({ left: 200, top: 46 })
  })

  it('stays inside the window at both edges', () => {
    expect(placeAreaMenu(anchor(1300), 180, 120, 44, null, null, 1366).left).toBe(1366 - 180 - 4)
    expect(placeAreaMenu(anchor(-20), 180, 120, 44, null, null, 1366).left).toBe(4)
  })

  it('moves left of the row’s transmit buttons where it would touch them, staying under the bar', () => {
    const at = placeAreaMenu(anchor(1000), 180, 120, 44, 78, tx, 1366)
    expect(at.top).toBe(46)
    expect(at.left + 180).toBeLessThanOrEqual(tx.left - 4)
  })

  it('hangs under the row where the window has no room left of the transmit buttons', () => {
    const narrow = { left: 150, right: 456, top: 80, bottom: 112 }
    const at = placeAreaMenu(anchor(200), 180, 120, 76, 114, narrow, 460)
    expect(at.top).toBeGreaterThanOrEqual(114)
    expect(at.left).toBeGreaterThanOrEqual(4)
    expect(at.left + 180).toBeLessThanOrEqual(460 - 4)
  })

  it('never returns a place that touches the transmit buttons, over a sweep of areas, sizes and windows', () => {
    for (const vw of [460, 780, 1100, 1366, 1920, 3440])
      for (const w of [120, 180, 320])
        for (const h of [70, 160, 320])
          for (let x = 0; x < vw; x += 37) {
            const keep = { left: vw - 266, right: vw - 10, top: 45, bottom: 77 }
            const at = placeAreaMenu(anchor(x), w, h, 44, 78, keep, vw)
            const touches = at.left < keep.right && at.left + w > keep.left && at.top < keep.bottom && at.top + h > keep.top
            expect(touches, `vw ${vw}, w ${w}, h ${h}, x ${x}: ${JSON.stringify(at)}`).toBe(false)
          }
  })
})
