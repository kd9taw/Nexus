// @vitest-environment jsdom
//
// THE REAL STRIPS INSIDE A BOARD FRAME. The transmit strip (components/CockpitTxStrip) and FT's QSO
// strip (components/OperateQsoStrip) find the box that scrolls by themselves: the strip's parent
// holding the dock for the fold and the parked heights, and the nearest `<main>` for bringing a
// focused or opened control out from behind what is parked and for FT's parked line. A frame that
// was not that `<main>` would leave all of it addressing nothing. So the real components are
// mounted in a real `BoardFrame`, and what they write and what they scroll is read off the frame.
// jsdom lays nothing out: the stickies are injected and the boxes stubbed, as the strips' own
// tests do (CockpitTxStrip.fold.test.tsx, OperateQsoStrip.parkLine.test.tsx).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { CockpitTxStrip, FOLD_ROOM_EM, keepInSight, revealAfterPress } from '../../components/CockpitTxStrip'
import { OperateQsoStrip } from '../../components/OperateQsoStrip'
import type { RadioStatus } from '../../types'
import { BoardPane, type BoardItemContext } from './BoardCanvas'
import { BoardFrame } from './BoardFrame'
import { coerceBoard } from './boardSchema'
import { CATALOG, FILL_IDS } from './boards.testkit'

vi.mock('../../api', () => ({ setFrequency: vi.fn(() => Promise.resolve(null)), haltTx: vi.fn() }))
vi.mock('../../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn() }))

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true, atu: false,
  holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true,
} as unknown as RadioStatus

const EM = 16
const STRIP_H = 40
const DOCK_H = 200
const KEEP_H = 50
/** Strip + whole dock + the room the fold leaves: the smallest frame that parks the dock whole. */
const FITS = STRIP_H + DOCK_H + FOLD_ROOM_EM * EM
const ZOOM = 1.75

const box = (top: number, height: number) => ({ x: 0, y: top, left: 0, right: 500, top, bottom: top + height, width: 500, height, toJSON() {} }) as DOMRect
let frameH = 0
let boxes: Record<string, DOMRect> = {}
let sheet: HTMLStyleElement | null = null

beforeEach(() => {
  frameH = 0
  boxes = {}
  sheet = document.createElement('style')
  sheet.textContent = '.cockpit-txstrip { position: sticky } .cockpit-txdock { position: sticky }'
  document.head.appendChild(sheet)
  // Only the FRAME has a height: were the strips to measure any other box as their shell, nothing would fold or park.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('board-frame') ? frameH : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('board-frame')) return 400 / ZOOM
    if (this.classList.contains('cockpit-txdock')) return this.getAttribute('data-fold') === 'on' ? 0 : DOCK_H
    if (this.classList.contains('cockpit-txdock-keep')) return KEEP_H
    if (this.classList.contains('cockpit-txstrip')) return STRIP_H
    if (this.classList.contains('cockpit-qso')) return 350 / ZOOM
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    for (const [c, b] of Object.entries(boxes)) if (this.classList.contains(c)) return b
    return box(0, 0)
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  sheet?.remove()
  sheet = null
})

const [F1] = FILL_IDS
function board(frame: string) {
  const res = coerceBoard({ v: 1, id: 'b', name: 'b', frame, layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: F1 }] }] } } }, CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const renderWidget = ({ item }: BoardItemContext) => (
  <BoardPane item={item} title={item.key}>
    <button type="button" className="in-widget">a control in a widget</button>
  </BoardPane>
)
const dock = (
  <div className="cockpit-txdock">
    <div className="cw-macros" />
    <div className="cw-send cockpit-txdock-keep" />
  </div>
)

function CwFrame() {
  return (
    <BoardFrame frame="cw" dock={dock} board={board('cw')} catalog={CATALOG} renderWidget={renderWidget}
      strip={<CockpitTxStrip radio={radio} onSetTxEnabled={() => {}} onTune={() => {}} onStopTx={() => {}} />} />
  )
}
function FtFrame() {
  const noop = vi.fn()
  return (
    <BoardFrame frame="ft" dock={<div className="cockpit-txdock" />} board={board('ft')} catalog={CATALOG} renderWidget={renderWidget}
      strip={<OperateQsoStrip qso={null} radio={radio} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onLog={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetHoldTxFreq={noop} />} />
  )
}
const frame = () => document.querySelector<HTMLElement>('.board-frame')!
const strip = () => document.querySelector<HTMLElement>('.cockpit-txstrip')!
const theDock = () => document.querySelector<HTMLElement>('.cockpit-txdock')!

describe('the real transmit strip in a board frame: the frame is the shell it measures and writes on', () => {
  it('the strip and the dock are the frame’s own children, and the frame is their nearest <main>', () => {
    frameH = 900
    render(<CwFrame />)
    expect(frame().tagName).toBe('MAIN')
    expect(strip().parentElement).toBe(frame())
    expect(theDock().parentElement).toBe(frame())
    expect(strip().closest('main')).toBe(frame())
    expect(document.querySelector('.in-widget')!.closest('main')).toBe(frame())
  })

  it('a frame with room parks the dock whole: the strip clears the whole dock and writes its parked height on the frame', () => {
    frameH = FITS
    boxes['cockpit-txstrip'] = box(100, 67)
    render(<CwFrame />)
    expect(theDock().getAttribute('data-fold')).toBeNull()
    expect(strip().style.getPropertyValue('--cockpit-txstrip-bottom')).toBe(`${DOCK_H}px`)
    expect(frame().style.getPropertyValue('--cockpit-txstrip-h'), 'what the frame’s scroll-padding-top reads').toBe('67px')
    expect(frame().style.getPropertyValue('--cockpit-txdock-keep-h')).toBe('')
  })

  it('one pixel short, the dock folds against the FRAME’S height, and the keep row’s height goes on the frame', () => {
    frameH = FITS - 1
    boxes['cockpit-txdock-keep'] = box(300, 156)
    render(<CwFrame />)
    expect(theDock().getAttribute('data-fold'), 'the strip measured some box other than the frame').toBe('on')
    expect(strip().style.getPropertyValue('--cockpit-txstrip-bottom')).toBe(`${KEEP_H}px`)
    expect(frame().style.getPropertyValue('--cockpit-txdock-keep-h'), 'what the frame’s scroll-padding-bottom reads').toBe('156px')
  })

  it('keepInSight brings something opened in a widget out from behind the parked keep row by scrolling the frame', () => {
    frameH = FITS - 1
    Object.assign(boxes, { 'cockpit-txstrip': box(100, 67), 'cockpit-txdock-keep': box(300, 156), 'board-frame': box(50, 400), 'in-widget': box(300, 61) })
    render(<CwFrame />)
    frame().scrollTop = 500
    keepInSight(document.querySelector<HTMLElement>('.in-widget')!)
    // Its centre (330.5) goes to the middle of the room between the strip (ends 167) and the keep row (300), in layout px.
    expect(frame().scrollTop).toBeCloseTo(500 + (330.5 - 233.5) / ZOOM, 3)
  })

  it('a Tab onto a control behind the keep row scrolls the FRAME, the strip-to-keep-row room, never a <main> round it', () => {
    frameH = FITS - 1
    Object.assign(boxes, { 'cockpit-txstrip': box(100, 67), 'cockpit-txdock-keep': box(300, 156), 'board-frame': box(50, 400), 'in-widget': box(300, 61) })
    const raf: Array<() => void> = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { raf.push(() => cb(0)); return raf.length })
    render(<main className="outer-main"><CwFrame /></main>)
    const outer = document.querySelector<HTMLElement>('.outer-main')!
    frame().scrollTop = 500
    fireEvent.keyDown(window, { key: 'Tab' })
    document.querySelector<HTMLElement>('.in-widget')!.focus()
    raf.splice(0).forEach((f) => f())
    expect(outer.scrollTop, 'a <main> outside the frame was scrolled').toBe(0)
    expect(frame().scrollTop).toBeCloseTo(500 + (330.5 - 233.5) / ZOOM, 3)
  })

  it('…and the control: something already in the clear moves nothing', () => {
    frameH = FITS - 1
    Object.assign(boxes, { 'cockpit-txstrip': box(100, 67), 'cockpit-txdock-keep': box(300, 156), 'board-frame': box(50, 400), 'in-widget': box(180, 40) })
    render(<CwFrame />)
    frame().scrollTop = 500
    keepInSight(document.querySelector<HTMLElement>('.in-widget')!)
    expect(frame().scrollTop).toBe(500)
  })

  it('revealAfterPress watches the frame’s own scroll: an operator who scrolled it in the gap is left where they are', () => {
    vi.useFakeTimers()
    try {
      frameH = 900
      render(<CwFrame />)
      const el = document.querySelector<HTMLElement>('.in-widget')!
      let ran = 0
      el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      revealAfterPress(el, () => { ran++ })
      vi.advanceTimersByTime(600)
      expect(ran, 'the frame did not scroll: the reveal runs').toBe(1)
      el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      revealAfterPress(el, () => { ran++ })
      frame().scrollTop = 123
      vi.advanceTimersByTime(600)
      expect(ran, 'the frame was scrolled in the gap: the reveal must not run').toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('what parks at a frame’s foot, and the head above the strip resting there', () => {
  // The frame's own padding, as the sheet gives it (`--board-gap`, 6 px): a sticky box parks inside it.
  const PAD = 6
  const [, F2] = FILL_IDS
  const headBoard = () => {
    const res = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'cw', head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: F2 }] }] } },
      layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: F1 }] }] } } }, CATALOG)
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }
  const renderHeadWidget = ({ item }: BoardItemContext) => (
    <BoardPane item={item} title={item.key}>
      <button type="button" className={item.widget === F2 ? 'in-head' : 'in-widget'}>a control</button>
    </BoardPane>
  )
  const HeadFrame = () => (
    <BoardFrame frame="cw" dock={dock} board={headBoard()} catalog={CATALOG} renderWidget={renderHeadWidget}
      strip={<CockpitTxStrip radio={radio} onSetTxEnabled={() => {}} onTune={() => {}} onStopTx={() => {}} />} />
  )
  const tab = (el: HTMLElement) => {
    const raf: Array<() => void> = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { raf.push(() => cb(0)); return raf.length })
    fireEvent.keyDown(window, { key: 'Tab' })
    el.focus()
    raf.splice(0).forEach((f) => f())
  }
  beforeEach(() => {
    sheet!.textContent += ` .board-frame { padding-bottom: ${PAD}px }`
  })

  it('the foot the frame’s scroll padding reads counts the frame’s own bottom padding, as the shells’ keep height does', () => {
    frameH = 900
    // Rendered px at the frame's zoom: the frame 400 tall over a layout height of 400 / 1.75.
    Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txstrip': box(100, 67), 'cockpit-txdock': box(300, 100) })
    render(<CwFrame />)
    expect(theDock().getAttribute('data-fold')).toBeNull()
    expect(frame().style.getPropertyValue('--cockpit-txstrip-foot-h'), 'the dock, the strip parked on it, and the padding they park inside')
      .toBe(`${Math.ceil(100 + 67 + PAD * ZOOM)}px`)
  })

  // THE STRIP PARKS ITS STOP TX LINE ALONE only where it and the parked keep row leave less than the dock's fold room
  // (CockpitTxStrip decideParkLine, RTTY at 514×342). Everywhere else it is exactly what it was: no class, attribute or
  // style of the line parking, and the foot the frame's scroll padding reads is the whole strip's rendered height.
  const keepMeasured = () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cockpit-txdock-keep') ? 500 / ZOOM : 0
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('cockpit-txdock-keep') ? KEEP_H : 0
    })
  }
  it('a folded dock with room for what scrolls: the strip carries nothing of the line parking, and its foot is the whole strip', () => {
    keepMeasured()
    frameH = FITS - 1
    Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txstrip': box(100, 70), 'cockpit-txdock-keep': box(300, KEEP_H * ZOOM) })
    render(<CwFrame />)
    expect(theDock().getAttribute('data-fold')).toBe('on')
    expect(strip().classList.contains('cockpit-ftstrip'), 'the strip took the line parking').toBe(false)
    expect(strip().hasAttribute('data-fold')).toBe(false)
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest')).toBe('')
    expect(strip().style.getPropertyValue('--board-dock-h')).toBe('')
    expect(frame().style.getPropertyValue('--cockpit-txstrip-foot-h')).toBe(`${Math.ceil(PAD * ZOOM + KEEP_H * ZOOM + 70)}px`)
  })

  it('…and where they leave less than that room, the strip parks its Stop TX line alone, by FT’s strip’s own rule', () => {
    keepMeasured()
    // The frame's room for the strip once the keep row parks, less the fold room, is one px short of the strip.
    frameH = STRIP_H + KEEP_H + FOLD_ROOM_EM * EM + PAD - 1
    // The strip 70 rendered over 40 layout px (1.75), its Stop TX line 21 rendered at its top: 12 layout px reached.
    Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txstrip': box(100, 70), 'cq-txctl': box(100, 21), 'cockpit-txdock-keep': box(300, KEEP_H * ZOOM) })
    render(<CwFrame />)
    expect(strip().classList.contains('cockpit-ftstrip')).toBe(true)
    expect(strip().getAttribute('data-fold')).toBe('on')
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest'), 'the strip under its line').toBe('28px')
    expect(strip().style.getPropertyValue('--board-dock-h'), 'the keep row it parks over').toBe(`${KEEP_H}px`)
    expect(frame().style.getPropertyValue('--cockpit-txstrip-foot-h'), 'the line alone over the keep row').toBe(`${Math.ceil(PAD * ZOOM + KEEP_H * ZOOM + 70 - 28 * ZOOM)}px`)
  })

  // The strip rests on the whole dock (Tempo at 780×438): the frame 50–450, the dock 100 tall, the padding 10.5, the strip
  // 67, so the strip's top stands at 272.5 and a head control's room is 50–272.5.
  const resting = () => Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txdock': box(340, 100), 'cockpit-txstrip': box(272.5, 67) })

  it('a Tab onto a head control behind the strip resting on the whole dock centres it in the room above the strip (Tempo’s waterfall toolbar)', () => {
    frameH = 900
    resting()
    boxes['in-head'] = box(270, 30)
    render(<main className="outer-main"><HeadFrame /></main>)
    expect(theDock().getAttribute('data-fold')).toBeNull()
    tab(document.querySelector<HTMLElement>('.in-head')!)
    expect(document.querySelector<HTMLElement>('.outer-main')!.scrollTop, 'a <main> outside the frame was scrolled').toBe(0)
    // Its centre (285) goes to the middle of 50–272.5, in layout px.
    expect(frame().scrollTop).toBeCloseTo((285 - (50 + 272.5) / 2) / ZOOM, 3)
  })

  it('…and on a folded dock’s keep row', () => {
    frameH = FITS - 1
    Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txdock-keep': box(390, 50), 'cockpit-txstrip': box(322.5, 67), 'in-head': box(330, 30) })
    render(<HeadFrame />)
    expect(theDock().getAttribute('data-fold')).toBe('on')
    tab(document.querySelector<HTMLElement>('.in-head')!)
    // The strip rests 50 + 10.5 + 67 over the frame's foot: its top at 322.5; the centre (345) to the middle of 50–322.5.
    expect(frame().scrollTop).toBeCloseTo((345 - (50 + 322.5) / 2) / ZOOM, 3)
  })

  it('…and the control: a head control already clear of the strip moves nothing', () => {
    frameH = 900
    resting()
    boxes['in-head'] = box(150, 30)
    render(<HeadFrame />)
    tab(document.querySelector<HTMLElement>('.in-head')!)
    expect(frame().scrollTop).toBe(0)
  })

  // PHONE'S DOCK at 780×438: its log entry's notes field sits in the dock's own log column (a scroller inside the sticky
  // dock), and Chrome's reveal of a plain focus() scrolled the frame, which moves nothing under a sticky dock, and left
  // the field 23 px under the column's foot. The column 348–432 rendered (48 layout px tall at 1.75), the field 414–455.
  const logDock = (
    <div className="cockpit-txdock">
      <div className="dock-log" style={{ overflowY: 'auto' }}>
        <textarea className="dock-notes" />
      </div>
    </div>
  )
  const columnStubs = () => {
    const was = { ch: vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!.get!).getMockImplementation()!,
      oh: vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!.get!).getMockImplementation()! }
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!.get!).mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('dock-log') ? 84 / ZOOM : was.ch.call(this)
    })
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!.get!).mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('dock-log') ? 84 / ZOOM : was.oh.call(this)
    })
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('dock-log') ? 200 : 0
    })
    Object.assign(boxes, { 'board-frame': box(50, 400), 'cockpit-txdock': box(218, 214), 'cockpit-txstrip': box(178, 40), 'dock-log': box(348, 84), 'dock-notes': box(414, 41) })
  }
  const focusPlain = (el: HTMLElement) => {
    const raf: Array<() => void> = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { raf.push(() => cb(0)); return raf.length })
    el.focus()
    raf.splice(0).forEach((f) => f())
  }

  it('a plain focus() on a field the dock’s own column clips scrolls THAT column the least that shows it, and nothing else', () => {
    frameH = 900
    render(<main className="outer-main"><BoardFrame frame="cw" dock={logDock} board={board('cw')} catalog={CATALOG} renderWidget={renderWidget}
      strip={<CockpitTxStrip radio={radio} onSetTxEnabled={() => {}} onTune={() => {}} onStopTx={() => {}} />} /></main>)
    columnStubs()
    focusPlain(document.querySelector<HTMLElement>('.dock-notes')!)
    expect(document.querySelector<HTMLElement>('.dock-log')!.scrollTop, 'its foot (455) to the column’s (432), in layout px').toBeCloseTo((455 - 432) / ZOOM, 3)
    expect(frame().scrollTop, 'the frame scrolled').toBe(0)
    expect(document.querySelector<HTMLElement>('.outer-main')!.scrollTop, 'a <main> outside the frame was scrolled').toBe(0)
  })

  it('…and the frame is not scrolled where it COULD be: it scrolls, and the field stands below its foot too', () => {
    frameH = 900
    sheet!.textContent += ' .board-frame, .outer-main { overflow-y: auto }'
    render(<main className="outer-main"><BoardFrame frame="cw" dock={logDock} board={board('cw')} catalog={CATALOG} renderWidget={renderWidget}
      strip={<CockpitTxStrip radio={radio} onSetTxEnabled={() => {}} onTune={() => {}} onStopTx={() => {}} />} /></main>)
    columnStubs()
    // The frame (and the <main> round it) as scrollers with range, the frame 50–450 rendered: the field's foot (455) is
    // past it, so a reveal that walked on past the dock would scroll it.
    const ch = vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!.get!).getMockImplementation()!
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!.get!).mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('board-frame') || this.classList.contains('outer-main') ? 400 / ZOOM : ch.call(this)
    })
    const sh = vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')!.get!).getMockImplementation()!
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')!.get!).mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('board-frame') || this.classList.contains('outer-main') ? 3000 : sh.call(this)
    })
    focusPlain(document.querySelector<HTMLElement>('.dock-notes')!)
    expect(document.querySelector<HTMLElement>('.dock-log')!.scrollTop).toBeCloseTo((455 - 432) / ZOOM, 3)
    expect(frame().scrollTop, 'the frame scrolled').toBe(0)
    expect(document.querySelector<HTMLElement>('.outer-main')!.scrollTop, 'a <main> outside the frame was scrolled').toBe(0)
  })

  // A FOCUS RIGHT AFTER A PRESS (clicking Log, then the screen focusing the call field again) waits out a double click's
  // second press, as revealAfterPress does, and then reveals, unless the operator scrolled in the gap.
  const pressThenFocus = (pressOn: Element) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    columnStubs()
    const notes = document.querySelector<HTMLElement>('.dock-notes')!
    pressOn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    focusPlain(notes)
  }
  const column = () => document.querySelector<HTMLElement>('.dock-log')!
  const cwFrame = (outside = false) => render(<>{outside && <header className="top-bar"><button type="button">bar</button></header>}<BoardFrame frame="cw" dock={logDock} board={board('cw')} catalog={CATALOG} renderWidget={renderWidget}
    strip={<CockpitTxStrip radio={radio} onSetTxEnabled={() => {}} onTune={() => {}} onStopTx={() => {}} />} /></>)
  afterEach(() => vi.useRealTimers())

  it('a focus a pointer press gave moves nothing at once, and is revealed once a double click’s second press can no longer come', () => {
    frameH = 900
    cwFrame()
    pressThenFocus(document.querySelector('.dock-notes')!)
    expect(column().scrollTop, 'moved before a second press could land').toBe(0)
    vi.advanceTimersByTime(600)
    expect(column().scrollTop).toBeCloseTo((455 - 432) / ZOOM, 3)
  })

  it('…not where the operator scrolled the column in the gap: their scroll stands', () => {
    frameH = 900
    cwFrame()
    pressThenFocus(document.querySelector('.dock-notes')!)
    column().scrollTop = 3
    vi.advanceTimersByTime(600)
    expect(column().scrollTop).toBe(3)
  })

  it('…and a press OUTSIDE the frame (the top bar, a portaled dialog) waits the same', () => {
    frameH = 900
    cwFrame(true)
    pressThenFocus(document.querySelector('.top-bar button')!)
    expect(column().scrollTop, 'moved before a second press could land').toBe(0)
    vi.advanceTimersByTime(600)
    expect(column().scrollTop).toBeCloseTo((455 - 432) / ZOOM, 3)
  })
})

describe('FT’s real QSO strip parks ABOVE the frame’s dock: the frame hands it the dock’s height', () => {
  const STRIP = { top: 400, height: 350 }
  const LINE_BOTTOM = 400 + 105
  const park = () => Object.assign(boxes, { 'cockpit-qso': box(STRIP.top, STRIP.height), 'ftstrip-line': box(STRIP.top + 4, LINE_BOTTOM - STRIP.top - 4) })
  const dockH = () => frame().style.getPropertyValue('--board-dock-h')
  const clear = () => frame().style.getPropertyValue('--board-dock-clear')
  const level = () => frame().style.getPropertyValue('--board-ftstrip-z')

  it('a frame with room for both: the whole dock’s height, in layout px for the offset and rendered for the scroll padding', () => {
    frameH = 1000
    park()
    boxes['board-frame'] = box(0, 400) // rendered 400 over a layout height of 400 / 1.75: the frame's zoom
    render(<FtFrame />)
    expect(frame().style.getPropertyValue('--cockpit-ftstrip-park-h'), 'the strip’s own line, which the frame reads').toBe('105px')
    expect(dockH(), 'the parked line would stand at the frame’s foot, under the dock').toBe(`${DOCK_H}px`)
    expect(clear()).toBe(`${Math.ceil(DOCK_H * ZOOM)}px`)
    expect(level(), 'with room for both the strip keeps the dock’s level, so the dock hides the rest of the strip').toBe('')
  })

  it('a frame too short for the dock and the line: only the room the line leaves, so Stop TX never leaves the top for the dock', () => {
    park()
    boxes['board-frame'] = box(0, 400)
    frameH = 150 // layout px; the line is 105 rendered = 60 layout
    render(<FtFrame />)
    expect(dockH()).toBe('90px')
    expect(level(), 'the line stands inside the dock’s box there: the strip must be over the dock').toBe('6')
    expect(parseFloat(dockH()) + 105 / ZOOM, 'the line’s top is inside the frame').toBeLessThanOrEqual(frameH)
  })

  it('a frame shorter than the line itself lifts it by nothing', () => {
    park()
    boxes['board-frame'] = box(0, 400)
    frameH = 40
    render(<FtFrame />)
    expect(dockH()).toBe('0px')
    expect(level()).toBe('6')
  })

  it('a dock that is not parked (no sticky rule reaches it) lifts nothing', () => {
    sheet!.textContent = ''
    frameH = 1000
    park()
    render(<FtFrame />)
    expect(dockH()).toBe('')
    expect(clear()).toBe('')
    expect(level()).toBe('')
  })

  it('a strip that parks no line there (every screen but FT) gets neither input: its own strip measures its own dock', () => {
    frameH = 900
    render(<CwFrame />)
    expect(dockH()).toBe('')
    expect(clear()).toBe('')
    expect(strip().style.getPropertyValue('--cockpit-txstrip-bottom')).toBe(`${DOCK_H}px`)
  })

  it('a dock React replaces is the dock that is watched: the new one grows, and the height follows', async () => {
    // jsdom has no ResizeObserver: one that records what each observer watches and can be fired by hand. The
    // frame keeps more than one (the dock's, its own size's), so each keeps its own set and `observed` is all of them.
    const live = new Set<{ cb: () => void; els: Set<Element> }>()
    const fire = () => {
      for (const o of [...live]) o.cb()
    }
    const watched = () => new Set([...live].flatMap((o) => [...o.els]))
    vi.stubGlobal('ResizeObserver', class {
      o = { cb: () => {}, els: new Set<Element>() }
      constructor(cb: () => void) {
        this.o.cb = cb
        live.add(this.o)
      }
      observe(el: Element) { this.o.els.add(el) }
      disconnect() { this.o.els = new Set() }
    })
    try {
      frameH = 1000
      park()
      const Frame = ({ dockKey }: { dockKey: string }) => (
        <BoardFrame frame="ft" dock={<div key={dockKey} className="cockpit-txdock" />} board={board('ft')} catalog={CATALOG} renderWidget={renderWidget}
          strip={<OperateQsoStrip qso={null} radio={radio} onSetMode={() => {}} onCallCq={() => {}} onResend={() => {}} onFreetext={() => {}} onLog={() => {}} onSetTxEnabled={() => {}} onSetTune={() => {}} onHaltTx={() => {}} onSetHoldTxFreq={() => {}} />} />
      )
      const { rerender } = render(<Frame dockKey="a" />)
      const first = theDock()
      expect(watched().has(first)).toBe(true)
      expect(dockH()).toBe(`${DOCK_H}px`)

      rerender(<Frame dockKey="b" />)
      const second = theDock()
      expect(second, 'React replaced the element').not.toBe(first)
      await new Promise((r) => setTimeout(r, 0)) // the frame's child-list observer reports
      expect(watched().has(second), 'the new dock is not watched: its growth would never be heard').toBe(true)
      expect(watched().has(first), 'the old dock is still watched').toBe(false)

      // The new dock grows, and only its own resize says so.
      vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!.get!).mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('board-frame')) return 400 / ZOOM
        if (this.classList.contains('cockpit-txdock')) return DOCK_H + 80
        if (this.classList.contains('cockpit-qso')) return 350 / ZOOM
        return 0
      })
      fire()
      expect(dockH(), 'the parked line would stand 80 px into the taller dock').toBe(`${DOCK_H + 80}px`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('unmounting leaves nothing on the frame', () => {
    frameH = 1000
    park()
    const { unmount } = render(<FtFrame />)
    const el = frame()
    expect(dockH()).not.toBe('')
    unmount()
    expect(el.style.getPropertyValue('--board-dock-h')).toBe('')
  })
})

describe('FT’s real QSO strip in a board frame: its parked line’s height goes on the frame', () => {
  it('the strip is the frame’s child, and the frame carries the height its scroll padding reads', () => {
    frameH = 1000
    const STRIP = { top: 400, height: 350 }
    const LINE_BOTTOM = 400 + 105
    Object.assign(boxes, { 'cockpit-qso': box(STRIP.top, STRIP.height), 'ftstrip-line': box(STRIP.top + 4, LINE_BOTTOM - STRIP.top - 4) })
    render(<FtFrame />)
    const qso = document.querySelector<HTMLElement>('.cockpit-qso')!
    expect(qso.parentElement).toBe(frame())
    expect(qso.style.getPropertyValue('--cockpit-ftstrip-rest'), 'the strip measured its park line').not.toBe('')
    expect(frame().style.getPropertyValue('--cockpit-ftstrip-park-h')).toBe(`${Math.ceil(LINE_BOTTOM - STRIP.top)}px`)
    // Stop TX is in the strip, outside the canvas.
    const stop = qso.querySelector('.op-btn.stop')!
    expect(stop).not.toBeNull()
    expect(document.querySelector('.board-canvas')!.contains(stop)).toBe(false)
  })
})
