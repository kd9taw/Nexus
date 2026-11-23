// @vitest-environment jsdom
//
// FT'S TRANSMIT STRIP, COMPUTED OVER THE REAL SHEETS (styles.css, cockpit-panes.css and the strip's own
// components/ftStrip.css) for the rendered elements: the cascade winners that make its height a function of
// the frame's width and keep every cell's width out of the contact's hands. Never a presence grep.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { css, loadSheets } from '../cssCascade.testkit'
import type { RadioStatus } from '../types'

beforeAll(() => loadSheets(['styles.css', 'cockpit-panes.css', 'components/ftStrip.css']))
afterEach(cleanup)

const radio = {
  dialMhz: 14.074, band: '20m', sideband: 'USB', txEnabled: true, transmitting: false, tuning: false,
  holdTxFreq: false, txEven: true, txCycleAuto: true, atu: false,
} as unknown as RadioStatus
const n = vi.fn()

function at(tier: BoardTier, width: number) {
  return render(
    <FrameInfoProvider value={{ tier, width, widgets: new Set() }}>
      <OperateQsoStrip qso={null} radio={radio} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onLog={n}
        onSetTxEnabled={n} onSetTune={n} onAtuTune={n} onHaltTx={n} onSetHoldTxFreq={n} onSetTxEven={n}
        onSetTxCycleAuto={n} onSkipTx1={n} nextSlotSec={7} telemetry={<i />} />
    </FrameInfoProvider>,
  ).container
}

describe('the strip is a column of explicit lines that never wrap', () => {
  it('the strip stacks its lines (never a wrapping row, whatever `.panel` says)', () => {
    const strip = at('lg', 1900).querySelector('.cockpit-ftstrip')!
    expect(css(strip, 'flex-direction')).toBe('column')
    expect(css(strip, 'flex-wrap')).toBe('nowrap')
  })
  it('each line is a row that clips rather than wraps or grows, at least the transmit floor tall', () => {
    for (const line of at('xs', 700).querySelectorAll('.ftstrip-line')) {
      expect(css(line, 'display')).toBe('flex')
      expect(css(line, 'flex-wrap')).toBe('nowrap')
      expect(css(line, 'overflow-x')).toBe('clip')
      expect(css(line, 'min-height')).toBe('32px')
    }
  })
  it('the ARM cell’s five controls stand at the transmit floor’s height', () => {
    for (const b of at('lg', 1900).querySelectorAll('.ftstrip-arm > button')) expect(css(b, 'min-height'), b.textContent ?? '').toBe('32px')
  })
})

describe('no cell’s width depends on state', () => {
  it('ARM, ROLE, STATE, MESSAGE and PERIOD neither grow nor shrink', () => {
    const c = at('xl', 2500)
    for (const cls of ['ftstrip-arm', 'ftstrip-role', 'ftstrip-state', 'ftstrip-msg', 'ftstrip-period', 'ftstrip-meters']) {
      expect(css(c.querySelector(`.${cls}`)!, 'flex'), cls).toBe('0 0 auto')
    }
  })
  it('the state cell is 27ch, 15ch in the short form; the message 24ch; both end in an ellipsis', () => {
    const wide = at('xl', 2500)
    expect(css(wide.querySelector('.ftstrip-state')!, 'width')).toBe('27ch')
    expect(css(wide.querySelector('.ftstrip-msg')!, 'width')).toBe('24ch')
    for (const row of wide.querySelectorAll('.ftstrip-state-row')) expect(css(row, 'text-overflow')).toBe('ellipsis')
    cleanup()
    expect(css(at('md', 1000).querySelector('.ftstrip-state')!, 'width')).toBe('15ch')
  })
  it('at lg the shared message/note cell is 24ch and does not grow', () => {
    const cell = at('lg', 1900).querySelector('.ftstrip-msgnote')!
    expect(css(cell, 'width')).toBe('24ch')
    expect(css(cell, 'flex')).toBe('0 0 auto')
  })
  it('the note cell elsewhere takes what its line leaves, from 12em, at one height', () => {
    const cell = at('xl', 2500).querySelector('.ftstrip-note')!
    expect(css(cell, 'flex')).toBe('1 1 0%')
    expect(css(cell, 'min-width')).toBe('12em')
    expect(css(cell, 'height')).toBe('calc(1.6em + 2px)')
  })
  it('the ruler the form is decided from marks each fixed width at its cell’s width, in its cell’s font', () => {
    const c = at('xl', 2500)
    const mark = (k: string) => c.querySelector(`.ftstrip-ruler > [data-w="${k}"]`)!
    expect(css(mark('state'), 'width')).toBe(css(c.querySelector('.ftstrip-state')!, 'width'))
    expect(css(mark('msg'), 'width')).toBe(css(c.querySelector('.ftstrip-msg')!, 'width'))
    expect(css(mark('note'), 'width')).toBe(css(c.querySelector('.ftstrip-note')!, 'min-width'))
    expect(css(mark('note'), 'font-size')).toBe(css(c.querySelector('.ftstrip-note')!, 'font-size'))
    expect(css(mark('noteTight'), 'font-size')).toBe(css(c.querySelector('.ftstrip-note')!, 'font-size'))
    for (const k of ['state', 'stateShort', 'msg']) expect(css(mark(k), 'font-size'), k).toBeNull()
    expect(css(c.querySelector('.ftstrip-ruler')!, 'visibility')).toBe('hidden')
    expect(css(c.querySelector('.ftstrip-ruler')!, 'position')).toBe('absolute')
    cleanup()
    const two = at('sm', 1000)
    expect(css(two.querySelector('.ftstrip-ruler > [data-w="stateShort"]')!, 'width')).toBe(css(two.querySelector('.ftstrip-state')!, 'width'))
    expect(css(two.querySelector('.ftstrip-ruler > [data-w="noteTight"]')!, 'width')).toBe(css(two.querySelector('.ftstrip-note')!, 'min-width'))
  })
  it('the free-text box flexes between 90 and 220 px', () => {
    const input = at('xl', 2500).querySelector('.ftstrip-free > input')!
    expect(css(input, 'flex')).toBe('0 1 220px')
    expect(css(input, 'min-width')).toBe('90px')
    expect(css(input.parentElement!, 'min-width'), 'the cell never shrinks under its box and buttons').toBe('min-content')
  })
  // Alone on its line (the five-line form) the free-text cell is the line: where even that is too narrow for the box at
  // 220 px and its buttons (780×438 at the app's 175 %, in Russian), the BOX gives way down to its 90 px, never the
  // buttons. Elsewhere it shares a line and never shrinks under them.
  // The PERIOD cell alone on its line (four and five lines) was wider than the line at 780×438, app 175 %, Russian, Larger
  // text, and cut. There it may wrap its controls onto a second row; elsewhere it shares a line and never shrinks.
  it('alone on its line, the period cell wraps its controls rather than run past the line’s end', () => {
    for (const form of ['four', 'five']) {
      const c = render(
        <section className="cockpit-qso cockpit-ftstrip" data-strip-form={form}>
          <div className="ftstrip-line">
            <div className="ftstrip-cell ftstrip-period" />
          </div>
        </section>,
      ).container
      const cell = c.querySelector('.ftstrip-period')!
      expect(css(cell, 'flex-wrap'), form).toBe('wrap')
      expect(css(cell, 'min-width'), form).toBe('0px')
      expect(css(cell, 'flex-shrink') ?? css(cell, 'flex'), form).toMatch(/^1$|^0 1 /)
      cleanup()
    }
    const shared = at('lg', 1900).querySelector('.ftstrip-period')!
    expect(css(shared, 'flex-wrap')).not.toBe('wrap')
  })
  it('in the five-line form the cell may shrink, the box down to its floor, the buttons whole', () => {
    const c = render(
      <section className="cockpit-qso cockpit-ftstrip" data-strip-form="five">
        <div className="ftstrip-line">
          <div className="ftstrip-cell ftstrip-free cq-free">
            <input />
            <button type="button">Send</button>
          </div>
        </div>
      </section>,
    ).container
    const cell = c.querySelector('.ftstrip-free')!
    expect(css(cell, 'min-width')).toBe('0px')
    expect(css(cell.querySelector('input')!, 'min-width')).toBe('90px')
    expect(css(cell.querySelector('button')!, 'flex'), 'Send never gives way').toBe('0 0 auto')
  })
  it('a control whose label changes holds every face in one grid cell, the unseen ones kept but hidden', () => {
    const c = at('xl', 2500)
    const faces = c.querySelector('.ftstrip-arm .op-btn.monitor .ftstrip-faces')!
    expect(css(faces, 'display')).toBe('inline-grid')
    const [shown, hidden] = [...faces.children]
    expect(css(shown, 'visibility')).not.toBe('hidden')
    expect(css(hidden, 'visibility')).toBe('hidden')
    expect(css(hidden, 'grid-area')).toBe(css(shown, 'grid-area'))
  })
})

// IN A FRAME THAT FOLDS ITS DOCK, the dock's parts join the frame's flow after the canvas. A strip standing BEFORE the canvas
// parks only at the foot, so scrolling down to the folded dock took Stop TX off the top of the window (ftdock probe, 780×438).
// Folded, the strip is the frame's LAST flow item, as the keyboard docks' keep row is, so its first line parks at the foot at
// every scroll position; unfolded, it keeps its place under the head.
describe('in a frame that folds its dock, the strip is last in the frame’s flow', () => {
  const strip = (fold: boolean) =>
    render(
      <FrameInfoProvider value={{ tier: 'sm', width: 780, widgets: new Set(), fold }}>
        <OperateQsoStrip qso={null} radio={radio} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onSetTxEnabled={n} onSetTune={n} onHaltTx={n}
          onSetHoldTxFreq={n} />
      </FrameInfoProvider>,
    ).container.querySelector('.cockpit-ftstrip')!
  it('folded: after every part of the dock (order 1, theirs 0), still parked at the foot', () => {
    const s = strip(true)
    expect(css(s, 'order')).toBe('1')
    expect(css(s, 'position')).toBe('sticky')
  })
  it('unfolded, and outside a frame: in its own place', () => {
    expect(css(strip(false), 'order')).toBeNull()
    cleanup()
    const bare = render(
      <OperateQsoStrip qso={null} radio={radio} onSetMode={n} onCallCq={n} onResend={n} onFreetext={n} onSetTxEnabled={n} onSetTune={n} onHaltTx={n} onSetHoldTxFreq={n} />,
    ).container.querySelector('.cockpit-ftstrip')!
    expect(css(bare, 'order')).toBeNull()
  })
})
