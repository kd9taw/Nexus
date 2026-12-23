// @vitest-environment jsdom
//
// THE BAR'S NEEDED WIDTH (shell/useBarFit `neededWidth`), on widths this test hands each element: jsdom
// lays nothing out, so every box is given its width here and the sum is what is checked. The fit level
// it feeds is real Chrome's to hold (scripts/browser-probe --desktop shell, topbarnow).
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cutWidth, neededWidth } from './useBarFit'

function box(el: HTMLElement, width: number) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ width, height: 20, left: 0, top: 0, right: width, bottom: 20, x: 0, y: 0, toJSON: () => ({}) })
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: width })
}
function el(tag: string, width: number, style = ''): HTMLElement {
  const e = document.createElement(tag)
  e.style.cssText = style
  box(e, width)
  return e
}
function bar(...children: HTMLElement[]): HTMLElement {
  const b = el('header', 400, 'padding: 0 6px; column-gap: 4px')
  b.append(...children)
  document.body.append(b)
  return b
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('neededWidth', () => {
  it('sums the children at their drawn widths, the gaps between them and the bar’s padding', () => {
    expect(neededWidth(bar(el('span', 60), el('span', 40), el('span', 80)))).toBe(12 + 180 + 2 * 4)
  })

  it('counts a floored child at its minimum, and skips what is not drawn or not in the line', () => {
    const lane = el('span', 300, 'min-width: 0px')
    lane.setAttribute('data-fit-floor', '')
    const b = bar(el('span', 60), lane, el('span', 50, 'display: none'), el('span', 70, 'position: absolute'), el('span', 40))
    expect(neededWidth(b)).toBe(12 + 100 + 2 * 4)
  })

  it('counts a child with no box of its own (the areas on the narrowest window) as its children, each an item of the line', () => {
    const nav = el('nav', 0, 'display: contents')
    nav.append(el('button', 50), el('button', 70), el('button', 30, 'display: none'))
    const b = bar(el('span', 60), nav, el('span', 40))
    // Four items on the line: three gaps. A nav counted as one empty box would have read 112 + 2 gaps.
    expect(neededWidth(b)).toBe(12 + 60 + 50 + 70 + 40 + 3 * 4)
  })

  it('counts a line of its own things (the second row’s sections and tools) as what they need on one line, not as the box it was drawn in', () => {
    // Drawn 300 px wide (it grew into the row's free room); its three buttons need 150 and two 3 px gaps,
    // and it is counted a px over, so a row full to within a px reads as not fitting.
    const nav = el('nav', 300, 'padding: 0 2px; column-gap: 3px')
    nav.setAttribute('data-fit-content', '')
    nav.append(el('button', 50), el('button', 70), el('button', 30), el('button', 90, 'display: none'), el('div', 200, 'position: absolute'))
    const b = bar(el('span', 60), nav, el('span', 40))
    expect(neededWidth(b)).toBe(12 + 60 + (4 + 150 + 2 * 3 + 1) + 40 + 2 * 4)
  })
})

describe('cutWidth, a line that cuts what it cannot hold', () => {
  const at = (e: HTMLElement, left: number, width: number) => {
    vi.spyOn(e, 'getBoundingClientRect').mockReturnValue({ width, height: 20, left, top: 0, right: left + width, bottom: 20, x: left, y: 0, toJSON: () => ({}) })
    Object.defineProperty(e, 'offsetWidth', { configurable: true, value: width })
    Object.defineProperty(e, 'clientWidth', { configurable: true, value: width })
    return e
  }
  const line = (readout: [number, number], cells: [number, number][], meters: [number, number]) => {
    const make = () => document.createElement('span')
    const b = at(make(), 0, 200), r = at(make(), ...readout)
    r.append(...cells.map((c) => at(make(), ...c)))
    b.append(r, at(make(), ...meters))
    return b
  }

  it('is the line’s own width while everything is inside it, however little that is', () => {
    expect(cutWidth(line([0, 100], [[0, 40], [50, 50]], [110, 90]))).toBe(200)
    expect(cutWidth(line([0, 100], [[0, 10]], [110, 20]))).toBe(200)
  })

  it('counts a part past the line’s end, and what a part holds past its own', () => {
    expect(cutWidth(line([0, 100], [[0, 40]], [130, 90]))).toBe(200 + 20)
    expect(cutWidth(line([0, 60], [[0, 40], [50, 50.4]], [70, 90]))).toBeCloseTo(200 + 40.4)
  })

  it('…but not words that take only the room nobody has (`data-fit-floor`), however far they reach past their own box', () => {
    const b = line([0, 100], [[0, 40]], [110, 90]), spare = at(document.createElement('span'), 40, 0)
    spare.setAttribute('data-fit-floor', '')
    spare.append(at(document.createElement('span'), 40, 300))
    b.children[0].append(spare)
    expect(cutWidth(b)).toBe(200)
  })

  it('…and sees nothing that is not drawn', () => {
    const b = line([0, 60], [[0, 40]], [70, 90])
    b.children[0].append(at(document.createElement('span'), 0, 0))
    expect(cutWidth(b)).toBe(200)
  })
})
