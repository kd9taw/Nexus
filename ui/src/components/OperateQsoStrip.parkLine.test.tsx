// @vitest-environment jsdom
//
// FT'S STRIP PARKS ITS FIRST LINE AT THE FOOT OF THE SHELL (OperateQsoStrip useParkLine, cockpit-panes.css
// `.cockpit-ftstrip`). At 150–175 % on a small window FT's header alone ran past the window's foot, so Stop TX was off
// screen as FT opened (900×600 / 175 %: the header ends at y 991 in a 600 px window, measured in Chrome). The strip is a
// shell child now and sticky at the bottom; FT's strip is 300–400 px there, taller than the whole scrollport, so it
// parks only its first line, the TX cluster with Stop TX, and waits the rest of its height past the foot. That rest is
// what this measures: the strip's height under the cluster's line, in layout px (window px over the UI zoom), less the
// strip's own bottom padding and border, which park with the line. jsdom lays nothing out: the boxes are stubbed.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { OperateQsoStrip } from './OperateQsoStrip'
import { FrameInfoProvider } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import type { RadioStatus } from '../types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', txAllowed: true, txEnabled: true, transmitting: false, tuning: false,
  txBusyReason: null, rigKeyed: false, holdTxFreq: false, txEven: true, txCycleAuto: true,
} as unknown as RadioStatus

const ZOOM = 1.75
/** The strip's box and its first line's, in window px from the window's top. */
const STRIP = { top: 400, height: 350 }
const LINE_BOTTOM = 400 + 105

/** The note cell's line, under the ARM cell's (the three-line form, xs: the transmitter alarm stands there). */
const ALARM_BOTTOM = 400 + 160
let shellH = 1000

function stub() {
  shellH = 1000
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'MAIN' ? shellH : 0
  })
  const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 500, width: 500, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('cockpit-qso')) return box(STRIP.top, STRIP.height)
    if (this.classList.contains('ftstrip-line')) {
      if (this.querySelector(':scope > .cq-txctl')) return box(STRIP.top + 4, LINE_BOTTOM - STRIP.top - 4)
      if (this.querySelector(':scope > .ftstrip-note')) return box(LINE_BOTTOM + 20, ALARM_BOTTOM - LINE_BOTTOM - 20)
      return box(ALARM_BOTTOM + 4, 30)
    }
    return box(0, 0)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('cockpit-qso') ? STRIP.height / ZOOM : 0
  })
}

function Strip({ withRadio = true }: { withRadio?: boolean }) {
  const noop = vi.fn()
  return (
    <OperateQsoStrip qso={null} radio={withRadio ? radio : undefined} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop}
      onLog={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop} onSetHoldTxFreq={noop} />
  )
}
const strip = () => document.querySelector<HTMLElement>('.cockpit-qso')!
const rest = () => strip().style.getPropertyValue('--cockpit-ftstrip-rest')
/** The rest as the strip writes it: EXACT, to the hundredth of a layout px, never rounded to a whole one. Rounded, a line
 *  under Stop TX's that grew (the TX meters' first readings) moved the rounding error, and Stop TX with it (0.8 px at
 *  1366×768 at 175 %, Chrome). */
const exact = (layoutPx: number) => `${Math.round(layoutPx * 100) / 100}px`
/** The strip in its shell, as OperateCockpit draws it (the shell is what the scroll padding goes on). */
function InShell({ tier = null, padBottom }: { tier?: BoardTier | null; padBottom?: string }) {
  const inner = (
    <main className="layout single operate-cockpit" style={padBottom ? { paddingBottom: padBottom } : undefined}>
      <Strip />
    </main>
  )
  return tier ? <FrameInfoProvider value={{ tier, width: 700, widgets: new Set() }}>{inner}</FrameInfoProvider> : inner
}

describe("FT's strip parks only its first line, the line with Stop TX", () => {
  it('writes the height under the TX cluster’s line, in layout px', () => {
    stub()
    render(<Strip />)
    expect(strip().classList.contains('cockpit-ftstrip'), 'the strip lost its parking rule').toBe(true)
    expect(strip().querySelector('.cq-txctl .op-btn.stop'), 'control: Stop TX is in the parked line').not.toBeNull()
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest')).toBe(exact((STRIP.top + STRIP.height - LINE_BOTTOM) / ZOOM))
  })

  it('less the strip’s own bottom padding and border, which park with the line', () => {
    stub()
    const s = document.createElement('style')
    s.textContent = '.cockpit-qso { padding-bottom: 3px; border-bottom: 1px solid }'
    document.head.appendChild(s)
    render(<Strip />)
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest')).toBe(exact((STRIP.top + STRIP.height - LINE_BOTTOM) / ZOOM - 4))
    s.remove()
  })

  it('a strip with no box (a keep-alive host under [hidden]) writes nothing, and parks whole if it ever shows that way', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(0)
    render(<Strip />)
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest')).toBe('')
  })

  it('with no radio there is no cluster, and nothing to park short of the whole strip', () => {
    stub()
    render(<Strip withRadio={false} />)
    expect(strip().style.getPropertyValue('--cockpit-ftstrip-rest')).toBe('')
  })
  it('the shell gets the parked line’s RENDERED height, which its scroll padding reads, so Tab never stops behind it', () => {
    stub()
    render(<InShell />)
    const shell = document.querySelector<HTMLElement>('main')!
    const reach = (LINE_BOTTOM - STRIP.top) / ZOOM
    expect(shell.style.getPropertyValue('--cockpit-ftstrip-park-h'), 'what parks is not cleared by a focus').toBe(`${Math.ceil(reach * ZOOM)}px`)
  })

  it('…and the shell’s own bottom padding under it, where the sticky line parks, so the last controls above it scroll clear', () => {
    stub()
    render(<InShell padBottom="12px" />)
    const shell = document.querySelector<HTMLElement>('main')!
    const reach = (LINE_BOTTOM - STRIP.top) / ZOOM
    expect(shell.style.getPropertyValue('--cockpit-ftstrip-park-h'), 'the parked line stands the padding above the foot').toBe(`${Math.ceil((reach + 12) * ZOOM)}px`)
  })

  it('where the note cell stands on a line under Stop TX’s (xs), that line parks too where both fit the scrollport', () => {
    stub()
    const { rerender } = render(<InShell />)
    expect(rest(), 'control: the note on the first line (one-line form), the first line parks').toBe(exact((STRIP.top + STRIP.height - LINE_BOTTOM) / ZOOM))
    rerender(<InShell tier="xs" />)
    expect(rest(), 'the alarm waits past the foot, out of sight, below Stop TX').toBe(exact((STRIP.top + STRIP.height - ALARM_BOTTOM) / ZOOM))
    const shell = document.querySelector<HTMLElement>('main')!
    expect(shell.style.getPropertyValue('--cockpit-ftstrip-park-h')).toBe(`${Math.ceil(ALARM_BOTTOM - STRIP.top)}px`)
  })

  it('where the two lines do not fit, only the first parks: Stop TX is never pushed above the window for the words', () => {
    stub()
    const { rerender } = render(<InShell tier="xs" />)
    // The two lines need (ALARM_BOTTOM - STRIP.top) / ZOOM layout px; one short of that.
    shellH = Math.ceil((ALARM_BOTTOM - STRIP.top) / ZOOM) - 1
    rerender(<InShell tier="xs" />)
    expect(rest(), 'the two lines park in a scrollport too short for them').toBe(exact((STRIP.top + STRIP.height - LINE_BOTTOM) / ZOOM))
  })
})
