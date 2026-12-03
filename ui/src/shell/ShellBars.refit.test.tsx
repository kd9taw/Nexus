// @vitest-environment jsdom
//
// THE FOLDED SLOT TIMING ACROSS A RE-FIT OF THE SECOND ROW. The row's fit (useBarFit) is taken again
// from level 0 whenever the row's width or its content's width changes (a 1 px resize, a chip's
// words), and climbs back before paint. The timing's panel, once open, must survive that climb when
// it ends where it started: still open, the same button, the keyboard where it was, Esc still closing
// it. And where the climb ends with the timing back in the line, the panel is gone cleanly.
//
// This file drives the REAL hook: jsdom lays nothing out, so the row is handed a width and its
// things their widths (the slot countdown too wide to stand beside the rest, so the timing folds),
// and a resize is delivered the way the browser delivers it, through the ResizeObserver. That the
// level follows a real window is real Chrome's to hold (scripts/browser-probe --desktop shell).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { startTransition } from 'react'
import { flushSync } from 'react-dom'
import { act, render, cleanup, fireEvent } from '@testing-library/react'
import { ChromeBars } from './chrome.testkit'
import type { RadioStatus } from '../types'

vi.mock('../api', () => ({
  appVersion: vi.fn(() => Promise.resolve('0.0.0')),
  repairClock: vi.fn(() => Promise.resolve(true)),
}))

/** The row's width, as the test sets it; every other box has none (the global bar stays at level 0). */
let rowWidth = 300
const observers: Array<() => void> = []
const resize = (width: number) => {
  rowWidth = width
  act(() => observers.forEach((fire) => fire()))
}

beforeEach(() => {
  document.documentElement.dataset.viewport = 'md'
  rowWidth = 300
  observers.length = 0
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('shell-row') ? rowWidth : 0
  })
  // The slot countdown in the line is wider than the row: at levels 0 and 1 the row does not fit, and
  // at level 2 (the timing behind its button) it does.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const width = this.classList.contains('shell-row') ? 0 : this.classList.contains('slot-clock') ? 400 : 10
    return { width, height: 20, left: 0, top: 0, right: width, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        observers.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.viewport
})

const radio = {
  dialMhz: 14.074, band: '20m', sideband: 'USB', rigMode: 'USB', rigConfirmed: true, nextSlotMs: 7300,
  txEven: true, txCycleAuto: true, txEnabled: false, txAllowed: true, transmitting: false, tuning: false,
  qsoRecording: false, catOk: true, timeSyncOk: true, clockOffsetMs: 420, clockAgeSecs: 60, clockServers: 3,
  clockRepairAvailable: true,
} as unknown as RadioStatus

function row() {
  const noop = () => {}
  const r = render(
    <ChromeBars
      mycall="KD9TAW" mygrid="EN52xa" radio={radio} link={{ tier: 'FT8', dtSec: 0.7 } as never} bandPlan={[]}
      onSetFrequency={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetTxEven={noop}
      onSetTxCycleAuto={noop} onSetHoldTxFreq={noop} tier="FT8" onTierChange={noop} onOpenGuide={noop}
      field={false} onFieldChange={noop} view="logbook"
    />,
  )
  return r.container.querySelector('.shell-row') as HTMLElement
}

/** The folded timing, opened from its button with the keyboard on it. */
function opened(el: HTMLElement) {
  expect(el.dataset.fit, 'the case is vacuous: the timing did not fold').toBe('2')
  const button = el.querySelector<HTMLButtonElement>('.shell-timing-btn')!
  button.focus()
  fireEvent.click(button)
  expect(el.querySelector('.shell-timing-panel'), 'the panel did not open').not.toBeNull()
  return button
}

describe('the timing’s panel across a re-fit of the row', () => {
  it('a re-fit that ends at the same level leaves the panel open, on the same button, with the keyboard still on it', () => {
    const el = row()
    const button = opened(el)
    resize(301)
    expect(el.dataset.fit).toBe('2')
    expect(el.querySelector('.shell-timing-panel'), 'the panel shut under the operator').not.toBeNull()
    expect(el.querySelector('.shell-timing-btn'), 'the button was drawn anew').toBe(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement, 'the keyboard left the button').toBe(button)
  })

  it('after that re-fit, with the keyboard in the panel, it stays there; Esc still closes the panel and the keyboard is back on the timing’s button', () => {
    const el = row()
    opened(el)
    const repair = el.querySelector<HTMLButtonElement>('.shell-timing-panel .clock-stack button')!
    repair.focus()
    expect(document.activeElement, 'control: the keyboard is in the panel').toBe(repair)
    resize(301)
    expect(document.activeElement, 'the keyboard left the panel').toBe(repair)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(el.querySelector('.shell-timing-panel')).toBeNull()
    const button = el.querySelector<HTMLButtonElement>('.shell-timing-btn')!
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
  })

  it('a re-fit that puts the timing back in the line closes the panel: no panel, no button, nothing left listening for Esc, the keyboard on nothing removed', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const keydowns = () => add.mock.calls.filter(([t]) => t === 'keydown').length - remove.mock.calls.filter(([t]) => t === 'keydown').length
    const el = row()
    const before = keydowns()
    opened(el)
    expect(keydowns(), 'control: the open panel listens for Esc').toBe(before + 1)
    resize(1000)
    expect(el.dataset.fit).toBe('0')
    expect(el.querySelector('.shell-tools > .slot-clock'), 'the timing is not back in the line').not.toBeNull()
    expect(el.querySelector('.shell-timing, .shell-timing-panel')).toBeNull()
    expect(keydowns(), 'the closed panel still listens for Esc').toBe(before)
    expect(document.activeElement?.isConnected, 'the keyboard is on a removed element').toBe(true)
    // Folded again, it is closed: the panel does not come back by itself.
    resize(300)
    expect(el.dataset.fit).toBe('2')
    expect(el.querySelector('.shell-timing-panel')).toBeNull()
    expect(el.querySelector('.shell-timing-btn')!.getAttribute('aria-expanded')).toBe('false')
  })

  // The settle can be heard more than once for one fit: while an update of a lower priority waits (here a resize
  // reported inside a transition; in the app, StrictMode's second run of the row's effects, or a resize that has not
  // been drawn yet), every render re-applies the row's queued steps and hands the hook a new fit, so it measures and
  // settles again. A settle that set state each time, even to what it already was, rendered again and settled again,
  // with no end: React stopped it at "Maximum update depth exceeded" and the screen fell to the crash page (an FT
  // screen whose row does not fit at its last level, every time it opened: CI's desktop probes, Tempo at 780×438).
  it('a settle with no panel open sets nothing, so the row settles while another re-fit waits', () => {
    rowWidth = 1000
    const el = row()
    expect(el.dataset.fit, 'control: the timing is in the line').toBe('0')
    rowWidth = 1001
    act(() => {
      startTransition(() => observers.forEach((fire) => fire()))
      flushSync(() => observers.forEach((fire) => fire()))
    })
    expect(el.isConnected, 'the row was torn down').toBe(true)
    expect(el.dataset.fit).toBe('0')
    expect(el.querySelector('.shell-timing, .shell-timing-panel')).toBeNull()
  })
})
