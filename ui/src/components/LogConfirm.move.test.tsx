// @vitest-environment jsdom
//
// THE LOG PROMPT CAN BE DRAGGED (#661). Its heading is the handle; the place is remembered and fitted into the window
// when the prompt opens. Once dragged it keeps off every transmit surface, not only the stops: PTT and the whole TX
// strip and dock as well. Dragging takes nothing from the keyboard: the box being typed in keeps the focus, and the
// heading is no Tab stop. A double-click on the heading gives the automatic place back.
//
// jsdom does not lay out, so the window and the surfaces' boxes are given here. The rule itself is
// features/logPromptPlace.test.ts; the pixels in real Chrome are the logmove probe's (ui/probe/logmove-probe.mjs).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chainOf, parseRules, winnerAt } from '../cssCascade'
import { LogConfirm } from './LogConfirm'
import { t } from '../i18n'
import type { LoggedQso } from '../types'

const QSO = { call: 'DL1ABC', band: '6m', mode: 'FT8' } as unknown as LoggedQso
const KEY = 'nexus.logPrompt.place'
type B = [left: number, top: number, right: number, bottom: number]
let win = { w: 1366, h: 768 }
/** How many window px one CSS px is (the app's zoom). */
let zoom = 1
let boxes: Record<string, B> = {}
const CARD_H = 509

const rect = ([left, top, right, bottom]: B) => ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => null }) as DOMRect
const px = (v: string) => (v ? parseFloat(v) : 0)
const backdrop = () => document.querySelector<HTMLElement>('.logconfirm-backdrop')!
const card = () => document.querySelector<HTMLElement>('.logconfirm')!
const head = () => document.querySelector<HTMLElement>('.logconfirm-head')!

const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!
const scrollH = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!
beforeEach(() => {
  localStorage.clear()
  win = { w: 1366, h: 768 }
  zoom = 1
  // FT at 1366×768: its TX strip with Stop TX in it, and its dock.
  boxes = { strip: [8, 300, 1358, 381], stop: [290, 307, 386, 339], dock: [8, 685, 1358, 762] }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('logconfirm-backdrop')) return rect([0, 0, win.w, win.h])
    if (this.classList.contains('logconfirm')) {
      // Where the backdrop's padding stands it; before it has been moved, as Chrome centres it (666,129).
      const s = backdrop().style
      const x = s.alignItems ? px(s.paddingLeft) * zoom : 666
      const y = s.alignItems ? px(s.paddingTop) * zoom : 129
      return rect([x, y, x + 420 * zoom, y + 511 * zoom])
    }
    const b = boxes[this.getAttribute('data-box') ?? '']
    return rect(b ?? [0, 0, 0, 0])
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('logconfirm-backdrop') ? win.w / zoom : 0 } })
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return this.classList.contains('logconfirm') ? CARD_H : 0 } })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width)
  Object.defineProperty(Element.prototype, 'scrollHeight', scrollH)
})

function Page() {
  return (
    <>
      <div><div><div className="op-controls" data-box="cluster" /></div></div>
      <div>
        <div data-box="higher" />
        <div>
          <div data-box="above" />
          <div className="cockpit-txstrip" data-box="strip"><button type="button" data-stop-control="stop-tx" data-box="stop">Stop TX</button></div>
          <div className="cockpit-txdock" data-box="dock"><button type="button" className="ph-ptt">PTT</button></div>
        </div>
      </div>
      <LogConfirm record={QSO} onConfirm={() => {}} onDiscard={() => {}} />
    </>
  )
}
const open = () => render(<Page />)
/** The moved card's corner and its cap, in CSS px; null while the automatic place stands. */
const place = () => {
  const s = backdrop().style
  return s.alignItems === 'flex-start' && s.justifyContent === 'flex-start' ? [px(s.paddingLeft), px(s.paddingTop), px(card().style.maxHeight)] : null
}
const drag = (from: [number, number], ...to: [number, number][]) => {
  fireEvent.pointerDown(head(), { clientX: from[0], clientY: from[1], pointerId: 1, button: 0 })
  for (const [x, y] of to) fireEvent.pointerMove(head(), { clientX: x, clientY: y, pointerId: 1 })
  const [x, y] = to[to.length - 1] ?? from
  fireEvent.pointerUp(head(), { clientX: x, clientY: y, pointerId: 1 })
}
const frames = () => act(() => new Promise<void>((r) => setTimeout(r, 80)))

describe('the log prompt can be dragged', () => {
  it('follows the pointer by its heading, and is remembered', () => {
    boxes = {}
    open()
    expect(place(), 'the automatic place, until it is dragged').toBeNull()
    fireEvent.pointerDown(head(), { clientX: 700, clientY: 150, pointerId: 1, button: 0 })
    fireEvent.pointerMove(head(), { clientX: 690, clientY: 140, pointerId: 1 })
    expect(place()?.slice(0, 2), 'it follows while the button is held').toEqual([656, 119])
    fireEvent.pointerMove(head(), { clientX: 700, clientY: 150, pointerId: 1 })
    fireEvent.pointerUp(head(), { clientX: 700, clientY: 150, pointerId: 1 })
    drag([700, 150], [600, 120], [500, 100])
    expect(place()).toEqual([466, 79, 768 - 8 - 79])
    expect(localStorage.getItem(KEY)).toBe('466,79')
    cleanup()
    open()
    expect(place(), 'the next prompt opens there').toEqual([466, 79, 681])
  })

  it('moves by the pointer’s own distance in a scaled window', () => {
    boxes = {}
    zoom = 1.25
    win = { w: 1920, h: 1080 }
    open()
    // From 666,129 on screen: 532.8,103.2 CSS px; 100 px of pointer is 80 of them.
    drag([700, 150], [600, 150])
    expect(place()!.slice(0, 2)).toEqual([453, 103])
  })

  it('dropped on the TX strip, Stop TX or PTT’s dock it stands clear of them', () => {
    open()
    // The card's corner to 200,310: over the strip and Stop TX. The nearest free place is under the strip.
    drag([700, 150], [234, 331])
    expect(place()).toEqual([200, 389, 685 - 8 - 389])
    drag([234, 410], [234, 780])
    expect(place(), 'over the dock').toEqual([200, 389, 288])
    drag([234, 410], [234, 30])
    expect(place(), 'the other side of the strip').toEqual([200, 8, 284])
  })

  it('a place saved on a bigger window is fitted into this one, and the saved one is kept', () => {
    localStorage.setItem(KEY, '3000,1400')
    open()
    expect(place()).toEqual([1366 - 8 - 420, 389, 288])
    expect(localStorage.getItem(KEY)).toBe('3000,1400')
  })

  it('a broken saved place is the automatic one', () => {
    localStorage.setItem(KEY, 'left')
    open()
    expect(place()).toBeNull()
  })

  it('moves out of the way when the window shrinks or a transmit surface moves', async () => {
    localStorage.setItem(KEY, '900,389')
    open()
    expect(place()).toEqual([900, 389, 288])
    win = { w: 1000, h: 768 }
    fireEvent(window, new Event('resize'))
    await frames()
    expect(place()).toEqual([1000 - 8 - 420, 389, 288])
    boxes = { ...boxes, strip: [8, 430, 992, 470], stop: [290, 435, 386, 465] }
    fireEvent.scroll(document.querySelector('.cockpit-txdock')!)
    await frames()
    expect(place()).toEqual([572, 8, 414])
  })

  it('moves out of the way when a surface is moved by a change of the document alone', async () => {
    localStorage.setItem(KEY, '900,389')
    open()
    expect(place()).toEqual([900, 389, 288])
    // No resize, no scroll, and nothing reports a size: the cockpit only takes a class, as when it goes on the air.
    boxes = { ...boxes, strip: [8, 430, 1358, 511], stop: [290, 437, 386, 469] }
    document.querySelector('.cockpit-txstrip')!.classList.add('keyed')
    await frames()
    expect(place()).toEqual([900, 8, 414])
  })

  it('is drawn off it in the same animation frame, not in React’s own time after it', async () => {
    localStorage.setItem(KEY, '900,389')
    open()
    boxes = { ...boxes, strip: [8, 430, 1358, 511], stop: [290, 437, 386, 469] }
    document.querySelector('.cockpit-txstrip')!.classList.add('keyed')
    // The change is reported before this frame is asked for, so this is the prompt's own frame, after its work in it.
    await Promise.resolve()
    const drawn = await new Promise((r) => requestAnimationFrame(() => r(place())))
    expect(drawn).toEqual([900, 8, 414])
  })

  // Sizes: the browser tells whoever watches that element, and nobody else. The place is read with no frame waited for.
  it.each([
    ['a surface that is no stop control and has none in it or beside it', 'cluster', { cluster: [800, 389, 1358, 420] }, [900, 428, 249]],
    ['the strip Stop TX stands in', 'strip', { strip: [8, 300, 1358, 420] }, [900, 428, 249]],
    ['what stands above the strip and pushes it down, its own size unchanged,', 'above', { strip: [8, 330, 1358, 411], stop: [290, 337, 386, 369] }, [900, 419, 258]],
    ['what stands above the whole cockpit and pushes it down', 'higher', { strip: [8, 330, 1358, 411], stop: [290, 337, 386, 369] }, [900, 419, 258]],
  ] as [string, string, Record<string, B>, number[]][])('moves out of the way before the next paint when %s changes size', (_, resized, to, stands) => {
    const observers: { seen: Set<Element>; fire: () => void }[] = []
    vi.stubGlobal('ResizeObserver', class {
      seen = new Set<Element>()
      constructor(cb: ResizeObserverCallback) { observers.push({ seen: this.seen, fire: () => cb([], this as unknown as ResizeObserver) }) }
      observe(e: Element) { this.seen.add(e) }
      unobserve(e: Element) { this.seen.delete(e) }
      disconnect() { this.seen.clear() }
    })
    try {
      localStorage.setItem(KEY, '900,389')
      open()
      expect(place()).toEqual([900, 389, 288])
      boxes = { ...boxes, ...to }
      const e = document.querySelector(`[data-box="${resized}"]`)!
      act(() => observers.filter((o) => o.seen.has(e)).forEach((o) => o.fire()))
      expect(place()).toEqual(stands)
    } finally {
      cleanup()
      vi.unstubAllGlobals()
    }
  })

  it('a click on the heading moves and saves nothing', () => {
    open()
    drag([700, 150], [701, 151])
    expect(place()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('a drag the system takes away leaves the prompt where it was last drawn, and saves nothing', () => {
    boxes = {}
    open()
    fireEvent.pointerDown(head(), { clientX: 700, clientY: 150, pointerId: 1, button: 0 })
    fireEvent.pointerMove(head(), { clientX: 600, clientY: 120, pointerId: 1 })
    fireEvent.pointerCancel(head(), { clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(head(), { clientX: 300, clientY: 300, pointerId: 1 })
    expect(place()?.slice(0, 2)).toEqual([566, 99])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('a double-click on the heading gives the automatic place back', () => {
    localStorage.setItem(KEY, '900,389')
    open()
    expect(place()).not.toBeNull()
    fireEvent.doubleClick(head())
    expect(place()).toBeNull()
    cleanup()
    open()
    expect(place(), 'and it stays so').toBeNull()
  })

  it('a moved prompt widens at its right edge by what the edge is dragged', () => {
    localStorage.setItem(KEY, '100,389')
    open()
    const handle = document.querySelector<HTMLElement>('.logconfirm-widen')!
    fireEvent.pointerDown(handle, { clientX: 520, pointerId: 1, button: 0 })
    fireEvent.pointerMove(handle, { clientX: 570, pointerId: 1 })
    fireEvent.pointerUp(handle, { clientX: 570, pointerId: 1 })
    expect(card().style.width).toBe('470px')
    expect(place()![0]).toBe(100)
  })
})

describe('the keyboard and the screen reader get what they had', () => {
  it('a drag leaves the focus in the box, the heading is no Tab stop, and the names are the same', () => {
    open()
    const dialog = screen.getByRole('dialog', { name: t('logPrompt.aria') })
    const box = within(dialog).getByLabelText(t('logPrompt.comment.label'))
    box.focus()
    // `false`: the press is prevented, so the browser neither moves the focus nor starts a text selection.
    expect(fireEvent.mouseDown(head())).toBe(false)
    drag([700, 150], [500, 400])
    expect(place()).not.toBeNull()
    expect(document.activeElement).toBe(box)
    expect(head().querySelector('[tabindex], button, input')).toBeNull()
    expect(head().hasAttribute('tabindex')).toBe(false)
    expect(within(dialog).getByRole('heading', { name: t('logPrompt.title') })).toBeTruthy()
  })

  it('the heading shows it can be dragged', () => {
    const sheet = readFileSync(resolve(process.cwd(), 'src', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    open()
    const rules = parseRules(sheet)
    expect(winnerAt(rules, 'dark', chainOf(head()), 'cursor')?.value).toBe('move')
    expect(winnerAt(rules, 'dark', chainOf(head()), 'touch-action')?.value).toBe('none')
    expect(head().title).toBe(t('logPrompt.move.title'))
  })
})
