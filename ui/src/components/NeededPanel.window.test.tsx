// @vitest-environment jsdom
//
// THE NEEDED BOARD DRAWS THE ROWS IN VIEW (useRowWindow), AND STILL WORKS THE STATION CHOSEN. A click on a row moves the
// radio and opens its cockpit, so what is held here is who is called when the list is long, half of it is not on the page
// and a refresh re-sorts it under the operator. jsdom lays nothing out, so this file gives it a board 400 px tall with
// rows of 40; the real geometry (heights, scrolling, every host) is ui/probe/neededrows-probe.mjs.
import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, render, cleanup, fireEvent } from '@testing-library/react'
import { LiveMetersActive, useScreenShown } from './LiveMeters'
import { NeededPanel } from './NeededPanel'
import type { NeedAlert } from '../types'

const ROW = 40
/** The board's width. */
const WIDE = 600
const N = 5000
/** Rows of two heights, as the real board has (a row with a second line, a row without). */
let uneven = false
/** The board's height, headings included. */
let tall = 400
const rowHeight = (el: Element) => (uneven && !el.matches('.np-header') && Number(el.querySelector('.qrz-link-call')?.textContent?.slice(1, -1)) % 5 === 0 ? 26 : ROW)

beforeEach(() => {
  uneven = false
  tall = 400
  localStorage.clear()
  vi.stubGlobal('IntersectionObserver', class {})
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const height = (el: Element) => (el.closest('[hidden]') ? 0 : el.matches('.np-grid') ? tall : el.matches('.np-row') ? rowHeight(el) : 0)
  const top = (el: Element): number => {
    const grid = el.closest('.np-grid')
    if (!grid || el === grid) return 0
    if (el.matches('[role="rowgroup"]')) return ROW - grid.scrollTop
    return el.matches('.np-header') ? 0 : top(el.parentElement!) + parseFloat((el as HTMLElement).style.top || '0')
  }
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return height(this)
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { top: top(this), height: height(this), bottom: top(this) + height(this), left: 0, right: WIDE, width: WIDE, x: 0, y: 0, toJSON: () => ({}) }
  })
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return height(this)
  })
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return ROW + parseFloat(this.querySelector<HTMLElement>('[role="rowgroup"]')?.style.height || '0')
  })
  Element.prototype.scrollTo = function (this: Element, to: ScrollToOptions) {
    this.scrollTop = Math.max(0, to.top ?? 0)
    fireEvent.scroll(this)
  } as Element['scrollTo']
  Element.prototype.scrollIntoView = function (this: Element) {
    const grid = this.closest('.np-grid')!
    const { top: t, bottom } = this.getBoundingClientRect()
    if (t < ROW) grid.scrollTop += t - ROW
    else if (bottom > tall) grid.scrollTop += bottom - tall
    fireEvent.scroll(grid)
  }
  document.head.innerHTML = '<style>.np-grid { overflow-y: auto }</style>'
})
afterEach(() => {
  cleanup()
  document.head.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (Element.prototype as Partial<Element>).scrollTo
  delete (Element.prototype as Partial<Element>).scrollIntoView
})
// The list library marks a scroll ended 150 ms after it, by a timer an unmounted board does not clear. Left pending, it
// fires once this file's window is gone, in the next file's time, and fails the run with every test passed.
afterAll(() => new Promise((done) => setTimeout(done, 300)))

const name = (i: number) => `K${i}A`
const alert = (i: number, priority: number): NeedAlert =>
  ({ call: name(i), entity: 'United States', band: '10m', zone: 5, tags: ['NewBand'], priority, headline: '', mode: 'Digital', freqMhz: 28.074 }) as NeedAlert
/** K0A first, K1A next, and so on; or the other way up. */
const list = (n = N, reversed = false) => Array.from({ length: n }, (_, i) => alert(i, reversed ? i + 1 : n - i))

function board(alerts = list()) {
  const worked: string[] = []
  const panel = (a: NeedAlert[]) => (
    // Strict, as the app's own tree is: every render runs twice in development.
    <StrictMode>
      <NeededPanel alerts={a} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={(x) => worked.push(x.call)} />
    </StrictMode>
  )
  const view = render(panel(alerts))
  const grid = view.container.querySelector<HTMLElement>('.np-grid')!
  const rows = () => [...grid.querySelectorAll<HTMLElement>('.np-row:not(.np-header)')]
  const callOf = (r: Element | null | undefined) => r?.querySelector('.qrz-link-call')?.textContent ?? null
  return {
    worked, grid, rows, callOf,
    calls: () => rows().map(callOf),
    row: (call: string) => rows().find((r) => callOf(r) === call),
    feed: (a: NeedAlert[]) => view.rerender(panel(a)),
    scroll: (px: number) => {
      grid.scrollTop = px
      fireEvent.scroll(grid)
    },
    /** The row drawn `px` below the headings. */
    under: (px: number) => rows().find((r) => r.getBoundingClientRect().top <= px + ROW && r.getBoundingClientRect().bottom > px + ROW)!,
  }
}
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k })

it('draws a screenful of 5,000 stations, and tells a screen reader how many there are and which each is', () => {
  const b = board()
  expect(b.rows().length).toBeGreaterThanOrEqual(9)
  expect(b.rows().length).toBeLessThan(35)
  expect(b.grid.getAttribute('aria-rowcount')).toBe(String(N + 1))
  expect(b.grid.querySelector('.np-header')!.getAttribute('aria-rowindex')).toBe('1')
  expect(b.calls()[0]).toBe('K0A')
  b.scroll(100_000)
  expect(b.rows().length).toBeLessThan(35)
  const seen = b.under(0)
  expect(b.callOf(seen)).toBe('K2500A')
  expect(seen.getAttribute('aria-rowindex')).toBe('2502')
  expect(document.querySelector('.np-count')!.textContent, 'the count is of the list').toBe(String(N))
})

it('a short list is drawn whole', () => {
  expect(board(list(3)).calls()).toEqual(['K0A', 'K1A', 'K2A'])
})

it('End, Home and the arrows walk the whole list, and Enter works the row they reach', () => {
  const b = board()
  act(() => b.rows()[0].focus())
  key('End')
  expect(b.callOf(document.activeElement)).toBe('K4999A')
  key('Enter')
  key('ArrowUp')
  key('Enter')
  key('Home')
  key('Enter')
  for (let i = 0; i < 60; i++) key('ArrowDown')
  key('Enter')
  expect(b.worked).toEqual(['K4999A', 'K4998A', 'K0A', 'K60A'])
})

it('the keyboard stays on its station when it is scrolled away from, and when a refresh sends it to the far end', () => {
  const b = board()
  act(() => b.row('K3A')!.focus())
  b.scroll(100_000)
  expect(b.callOf(document.activeElement), 'scrolled away').toBe('K3A')
  b.feed(list(N, true))
  expect(b.callOf(document.activeElement), 're-sorted').toBe('K3A')
  expect(document.activeElement!.getAttribute('aria-rowindex')).toBe(String(N - 3 + 1))
  key('Enter')
  key('ArrowUp')
  key('Enter')
  expect(b.worked).toEqual(['K3A', 'K4A'])
  expect(b.rows().length).toBeLessThan(40)
})

it('once its station has left the list, Enter works nothing and an arrow takes the row now in its place', () => {
  const b = board()
  act(() => b.row('K3A')!.focus())
  b.scroll(100_000)
  b.feed(list().filter((a) => a.call !== 'K3A'))
  expect(document.activeElement, 'the keyboard is on the list itself').toBe(b.grid)
  key('Enter')
  expect(b.worked).toEqual([])
  key('ArrowDown')
  key('Enter')
  expect(b.worked).toEqual(['K4A'])
})

it('the list keeps one tab stop wherever it is scrolled', () => {
  const b = board()
  const stops = () => b.rows().filter((r) => r.tabIndex === 0).map(b.callOf)
  expect(stops()).toEqual(['K0A'])
  b.scroll(100_000)
  expect(stops()).toEqual(['K0A'])
  act(() => b.under(0).focus())
  b.scroll(0)
  expect(stops()).toEqual(['K2500A'])
})

it('two clicks with a re-sort between them: the second, on the station clicked first, works that station again', () => {
  const b = board()
  b.scroll(4000)
  const first = b.under(100)
  const chosen = b.callOf(first)
  fireEvent.click(first)
  b.feed(list(N, true))
  const there = b.under(100)
  expect(b.callOf(there), 'CONTROL: the re-sort put another station under the pointer').not.toBe(chosen)
  expect(first.isConnected, 'the station clicked is still on the page, as the row it was').toBe(true)
  fireEvent.click(first)
  expect(b.worked).toEqual([chosen, chosen])
  fireEvent.click(there)
  expect(b.worked[2], 'a click on another row works the station that row names').toBe(b.callOf(there))
})

it('a row is never handed to another station: an element names one call for as long as it is on the page', () => {
  const b = board()
  const was = new Map<Element, string | null>()
  const look = () => {
    for (const r of b.rows()) {
      if (was.has(r)) expect(b.callOf(r)).toBe(was.get(r))
      was.set(r, b.callOf(r))
    }
  }
  look()
  for (const px of [200, 420, 5000, 4800, 0]) {
    b.scroll(px)
    look()
  }
  b.feed(list(N, true))
  look()
  b.feed([alert(9001, 1e6), ...list(N, true)])
  look()
})

it('rows arriving above the view leave it where it was; a new order keeps the scroll; the top stays the top', () => {
  const b = board()
  b.scroll(4000)
  const at = b.callOf(b.under(0))
  b.feed([alert(9001, 1e6), alert(9002, 1e6), ...list()])
  expect(b.callOf(b.under(0))).toBe(at)
  expect(b.grid.scrollTop).toBe(4000 + 2 * ROW)
  b.feed(list())
  expect(b.callOf(b.under(0))).toBe(at)
  b.feed(list(N, true))
  expect(b.grid.scrollTop).toBe(4000)
  b.scroll(0)
  b.feed([alert(9003, 1e6), ...list(N, true)])
  expect(b.grid.scrollTop).toBe(0)
  expect(b.calls()[0]).toBe('K9003A')
})

it('with rows of different heights too', () => {
  uneven = true
  const b = board()
  b.scroll(4000)
  const seen = () => {
    const r = b.under(0)
    return [b.callOf(r), r.getBoundingClientRect().top]
  }
  const at = seen()
  b.feed([...Array.from({ length: 5 }, (_, i) => alert(9001 + i, 1e6)), ...list()])
  expect(seen()).toEqual(at)
  b.feed(list())
  expect(seen()).toEqual(at)
  const px = b.grid.scrollTop
  b.feed(list(N, true))
  expect(b.grid.scrollTop, 'a new order keeps the scroll').toBe(px)
  act(() => b.under(0).focus())
  b.scroll(90_000)
  key('ArrowDown')
  const r = document.activeElement!.getBoundingClientRect()
  expect(r.top).toBeGreaterThanOrEqual(ROW)
  expect(r.bottom).toBeLessThanOrEqual(400)
})

// What the rows in view do over a refresh is read row by row: where each stands, px from the top of the board.
describe('the view is held by the move most rows in it made', () => {
  type Board = ReturnType<typeof board>
  const stand = (b: Board) => new Map(b.rows().filter((r) => r.getBoundingClientRect().bottom > ROW && r.getBoundingClientRect().top < tall).map((r) => [b.callOf(r)!, r.getBoundingClientRect().top]))
  /** A new station just below K`i`A, and one at the head of the list. */
  const below = (i: number, id = 8000 + i) => alert(id, N - i - 0.5)
  const above = (id = 9001) => alert(id, 1e6)

  it.each([['rows of one height', false], ['rows of two heights', true]])('one station above the view and one near its top: the rows below that one do not move (%s)', (_, two) => {
    uneven = two
    const b = board()
    b.scroll(4000)
    const was = stand(b)
    const first = Number([...was.keys()][0].slice(1, -1))
    b.feed([above(), below(first + 1), ...list()])
    const now = stand(b)
    expect(now.has(name(8000 + first + 1)), 'CONTROL: the second new station is in view').toBe(true)
    const rest = [...was].filter(([c]) => Number(c.slice(1, -1)) > first + 1)
    expect(rest.length).toBeGreaterThan(5)
    for (const [c, y] of rest) expect([c, now.get(c)]).toEqual([c, y])
  })

  it('stations arriving in three places in view, so that no move is made by half the rows: the largest run stays', () => {
    const b = board()
    b.scroll(4000)
    const was = stand(b)
    const first = Number([...was.keys()][0].slice(1, -1))
    b.feed([above(), below(first + 1), below(first + 3), below(first + 7), ...list()])
    for (const i of [4, 5, 6, 7]) expect([i, stand(b).get(name(first + i))]).toEqual([i, was.get(name(first + i))])
  })

  it('a view of two stations: with one arriving above and one between them, the upper one stays', () => {
    tall = 3 * ROW
    const b = board()
    b.scroll(4000)
    const was = stand(b)
    const [upper] = was.keys()
    expect(was.size).toBe(2)
    b.feed([above(), below(Number(upper.slice(1, -1))), ...list()])
    expect(stand(b).get(upper)).toBe(was.get(upper))
  })

  it('a view of two stations: one leaves as one arrives above, and the other stays', () => {
    tall = 3 * ROW
    const b = board()
    b.scroll(4000)
    const was = stand(b)
    const [upper, lower] = was.keys()
    b.feed([above(), ...list().filter((a) => a.call !== upper)])
    expect(stand(b).get(lower)).toBe(was.get(lower))
  })

  // A pointer resting on the board (#670): the station under it is the one a press would work, so that one stands still.
  describe('with a pointer resting on the second row in view', () => {
    const point = (y: number, x = WIDE / 2) => fireEvent.pointerMove(document.body, { clientX: x, clientY: y })
    const SECOND = ROW + ROW + ROW / 2
    it.each([
      ['a station arrives just below it', (first: number) => [below(first + 1), ...list()]],
      ['a station just below it leaves', (first: number) => list().filter((a) => a.call !== name(first + 2))],
      ['one arrives above the view and one just below it', (first: number) => [above(), below(first + 1), ...list()]],
    ])('%s, so that more rows in view move one way than stay with it: the row under the pointer stays', (_, feed) => {
      const b = board()
      b.scroll(4000)
      const was = stand(b)
      const first = Number([...was.keys()][0].slice(1, -1))
      point(SECOND)
      const pointed = b.callOf(b.under(SECOND - ROW))
      expect(pointed, 'CONTROL: the pointer is on the second row').toBe(name(first + 1))
      b.feed(feed(first))
      expect([pointed, stand(b).get(pointed!)]).toEqual([pointed, was.get(pointed!)])
      expect(b.callOf(b.under(SECOND - ROW)), 'the station under the pointer is the one it rested on').toBe(pointed)
    })

    it.each([
      ['moved beside the board', 0, () => fireEvent.pointerMove(document.body, { clientX: WIDE + 10, clientY: SECOND })],
      ['gone out of the window', 0, () => fireEvent.pointerOut(document.body, { relatedTarget: null })],
      // Over the part of the top row that the headings cover.
      ['onto the headings', ROW / 2, () => fireEvent.pointerMove(document.body, { clientX: WIDE / 2, clientY: ROW - 5 })],
    ])('the pointer %s: the most rows stay, as with no pointer', (_, off, leave) => {
      const b = board()
      b.scroll(4000 + off)
      const was = stand(b)
      const first = Number([...was.keys()][0].slice(1, -1))
      point(SECOND)
      leave()
      b.feed([below(first + 1), ...list()])
      const rest = [...was].filter(([c]) => Number(c.slice(1, -1)) > first + 1)
      expect(rest.length).toBeGreaterThan(5)
      for (const [c, y] of rest) expect([c, stand(b).get(c)]).toEqual([c, y])
    })

    it('it and the next station are both sent far down as five arrive above: the most rows in view stand still', () => {
      const b = board()
      b.scroll(4000)
      const was = stand(b)
      const first = Number([...was.keys()][0].slice(1, -1))
      point(SECOND)
      const pair = [name(first + 1), name(first + 2)]
      const l = list().map((a, i) => (pair.includes(a.call) ? { ...a, priority: N - first - 40 - i * 0.1 } : a))
      b.feed([above(9001), above(9002), above(9003), above(9004), above(9005), ...l])
      const rest = [...was].filter(([c]) => !pair.includes(c))
      expect(rest.length).toBeGreaterThan(5)
      for (const [c, y] of rest) expect([c, stand(b).get(c)]).toEqual([c, Number(c.slice(1, -1)) > first + 2 ? y : y + 2 * ROW])
    })

    // No other row made its move, so it is not followed: following it would move every other row in view. The board
    // drew every row before it drew those in view and behaved so then.
    it('the station under it swaps places with the next: the view stands still, and the next slides under the pointer', () => {
      const b = board()
      b.scroll(4000)
      const was = stand(b)
      const first = Number([...was.keys()][0].slice(1, -1))
      point(SECOND)
      const l = list()
      ;[l[first + 1], l[first + 2]] = [{ ...l[first + 2], priority: l[first + 1].priority }, { ...l[first + 1], priority: l[first + 2].priority }]
      b.feed(l)
      expect(b.grid.scrollTop).toBe(4000)
      expect(b.callOf(b.under(SECOND - ROW))).toBe(name(first + 2))
      expect(stand(b).get(name(first + 1))).toBe(was.get(name(first + 2)))
    })

    // A need's priority is a tier, so a station whose rarity changes jumps several places, often in a refresh that also
    // brings stations above the view. The station under the pointer alone made its move: the rest of the view holds.
    it.each([3, 10, -3])('five stations arrive above the view as the one under it moves %i places: the other rows stand still', (by) => {
      const b = board()
      b.scroll(4000)
      const was = stand(b)
      const first = Number([...was.keys()][0].slice(1, -1))
      point(SECOND)
      const pointed = name(first + 1)
      expect(b.callOf(b.under(SECOND - ROW)), 'CONTROL: the pointer is on the second row').toBe(pointed)
      const to = first + 1 + by
      const l = list().map((a) => (a.call === pointed ? { ...a, priority: N - to + (by > 0 ? -0.5 : 0.5) } : a))
      b.feed([above(9001), above(9002), above(9003), above(9004), above(9005), ...l])
      // The rows it passed moved one place against the rest: the larger of the two groups stands still, as it would with no
      // pointer, and the other shifts by that one row. No row in view moves by the five that arrived.
      const passed = (i: number) => (by > 0 ? i > first + 1 && i <= to : i >= to && i < first + 1)
      const others = [...was].filter(([c]) => c !== pointed)
      const [them, rest] = [others.filter(([c]) => passed(Number(c.slice(1, -1)))), others.filter(([c]) => !passed(Number(c.slice(1, -1))))]
      const [still, shifted] = them.length > rest.length ? [them, rest] : [rest, them]
      expect(still.length).toBeGreaterThan(4)
      for (const [c, y] of still) expect([c, stand(b).get(c)]).toEqual([c, y])
      const step = them === shifted ? (by > 0 ? -ROW : ROW) : by > 0 ? ROW : -ROW
      for (const [c, y] of shifted) expect([c, stand(b).get(c)]).toEqual([c, y + step])
    })

    it('a re-sort that takes the station under the pointer far away does not take the view with it', () => {
      const b = board()
      b.scroll(4000)
      const first = Number([...stand(b).keys()][0].slice(1, -1))
      point(SECOND)
      b.feed([alert(first + 1, 1e6), ...list().filter((a) => a.call !== name(first + 1))])
      expect(b.grid.scrollTop).toBe(4000)
    })
  })

  it('a view of two stations in a list turned over keeps its scroll, and follows neither', () => {
    tall = 3 * ROW
    const b = board()
    b.scroll(4000)
    b.feed(list(N, true))
    expect(b.grid.scrollTop).toBe(4000)
  })

  it('scrolled by a few pixels is not at the top: a new station moves no row; unscrolled, it is seen', () => {
    const b = board()
    for (const px of [1, 10, ROW]) {
      b.feed(list())
      b.scroll(px)
      const was = stand(b).get('K3A')
      b.feed([above(), ...list()])
      expect([px, stand(b).get('K3A')]).toEqual([px, was])
    }
    b.feed(list())
    b.scroll(0)
    b.feed([above(), ...list()])
    expect([b.grid.scrollTop, b.calls()[0]]).toEqual([0, 'K9001A'])
  })
})

// The board in a kept-alive screen, hidden and shown (#670): the row window and the kept tab stop together.
describe('its screen hidden and shown again', () => {
  // As features/selfFed/feeds hands a board its list: none while its screen is hidden.
  const NONE: NeedAlert[] = []
  const OnScreen = ({ alerts, onWork }: { alerts: NeedAlert[]; onWork: (a: NeedAlert) => void }) => (
    <NeededPanel alerts={useScreenShown() ? alerts : NONE} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={onWork} />
  )

  function kept(alerts = list()) {
    const worked: string[] = []
    const panel = (a: NeedAlert[], shown: boolean) => (
      <StrictMode>
        <div hidden={!shown}>
          <LiveMetersActive.Provider value={shown}>
            <OnScreen alerts={a} onWork={(x) => worked.push(x.call)} />
          </LiveMetersActive.Provider>
        </div>
      </StrictMode>
    )
    const view = render(panel(alerts, true))
    const grid = view.container.querySelector<HTMLElement>('.np-grid')!
    const rows = () => [...grid.querySelectorAll<HTMLElement>('.np-row:not(.np-header)')]
    const callOf = (r: Element | null | undefined) => r?.querySelector('.qrz-link-call')?.textContent ?? null
    const under = (px: number) => rows().find((r) => r.getBoundingClientRect().top <= px + ROW && r.getBoundingClientRect().bottom > px + ROW)!
    return {
      worked, grid, rows, callOf, under,
      stop: () => rows().filter((r) => r.tabIndex === 0).map(callOf),
      scroll: (px: number) => {
        grid.scrollTop = px
        fireEvent.scroll(grid)
      },
      hide: (a = alerts) => view.rerender(panel(a, false)),
      show: (a = alerts) => view.rerender(panel(a, true)),
    }
  }

  it('holds no row while hidden, through refreshes, and a screenful in the render that shows it', () => {
    const b = kept()
    b.scroll(100_000)
    b.hide()
    expect(b.rows()).toEqual([])
    b.hide(list(N, true))
    expect(b.rows()).toEqual([])
    b.show()
    expect(b.rows().length).toBeGreaterThanOrEqual(9)
    expect(b.rows().length).toBeLessThan(35)
    expect(b.grid.getAttribute('aria-rowcount')).toBe(String(N + 1))
  })

  it.each([
    ['a click on a row', (r: HTMLElement) => (r.focus(), fireEvent.click(r))],
    ['Enter on a row', (r: HTMLElement) => (r.focus(), key('Enter'))],
    ['the menu, the keyboard on a row', (r: HTMLElement) => r.focus()],
  ])('left by %s: the same scroll, top row and tab stop, and nothing focused or scrolled to, however often', (_, leave) => {
    const b = kept()
    b.scroll(100_000)
    const chosen = b.callOf(b.under(80))
    const top = b.callOf(b.under(0))
    act(() => void leave(b.under(80)))
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const reveal = vi.spyOn(Element.prototype, 'scrollIntoView')
    for (let i = 0; i < 3; i++) {
      b.hide()
      b.hide(list())
      b.show(list())
      expect([b.grid.scrollTop, b.callOf(b.under(0)), b.stop()]).toEqual([100_000, top, [chosen]])
    }
    expect(focus).not.toHaveBeenCalled()
    expect(reveal).not.toHaveBeenCalled()
    expect(b.grid.hasAttribute('tabindex')).toBe(false)
    act(() => b.under(80).focus())
    key('Enter')
    expect(b.worked[b.worked.length - 1]).toBe(chosen)
  })

  it('a refresh while away: the scroll it was left at, and the tab stop on its station wherever the list has it now', () => {
    const b = kept()
    b.scroll(100_000)
    const chosen = b.callOf(b.under(80))
    act(() => b.under(80).focus())
    b.hide()
    const more = [alert(9001, 1e6), alert(9002, 1e6), ...list()]
    b.hide(more)
    b.show(more)
    expect([b.grid.scrollTop, b.stop()]).toEqual([100_000, [chosen]])
    b.hide()
    b.show(list(N, true))
    expect([b.grid.scrollTop, b.stop()], 'thousands of places away').toEqual([100_000, [chosen]])
    expect(b.rows().length).toBeLessThan(40)
    act(() => b.rows().find((r) => r.tabIndex === 0)!.focus())
    key('Enter')
    expect(b.worked).toEqual([chosen])
  })

  it('its station has left meanwhile: the tab stop keeps its place, though that place is out of view', () => {
    const b = kept()
    act(() => b.rows()[3].focus())
    b.scroll(100_000)
    b.hide()
    b.show(list().filter((a) => a.call !== 'K3A'))
    expect(b.stop()).toEqual(['K4A'])
    expect(b.grid.scrollTop).toBe(100_000)
  })
})
