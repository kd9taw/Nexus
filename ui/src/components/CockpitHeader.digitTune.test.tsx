// @vitest-environment jsdom
//
// ONE WHEEL EVENT ⇒ ONE CHANGE, on the shared main dial.
//
// THE HAZARD THIS FILE EXISTS FOR. `CockpitHeader` already attaches a NATIVE, non-passive wheel
// listener to `.ch-readout` (useWheelTune), and the per-digit hit regions live INSIDE that
// element. Any handler on a digit therefore sees an event that also bubbles to the hook. Measured
// on a probe before this was built: a digit listener without `stopPropagation` moved the dial
// twice (`setFrequency` calls `[14.075, 14.0741]`) and, because the backend is latest-wins, the
// DIGIT's 1 kHz was the one silently discarded. A React `onWheel` on the digit cannot fix it —
// React 18 delegates to the render root, so the ancestor's native listener has already run, and
// React's wheel listener is passive so it cannot `preventDefault` either. Both halves fail
// quietly, and each component looks correct in isolation.
//
// THE SHAPE THAT MAKES IT UNREPRESENTABLE: there is still exactly ONE listener, ONE accumulator,
// ONE optimistic target and ONE flush. The digit under the pointer only chooses the STEP for that
// event (`resolveStepHz`). Nothing was removed — the step selector still drives the nudge buttons
// and the scope wheel, and wheeling a NON-digit part of the readout still uses it.
//
// All six main dials (Operate, Phone, CW, RTTY, SSTV, Tempo) render through this one component,
// so every assertion here covers all six. Tempo was added last and is the reason to say the count
// out loud: it rendered this header for months WITHOUT `digitTune`, and nothing here could see
// that — this file proves the mechanism, never that a given cockpit asked for it. What each
// cockpit passes is pinned where that cockpit is (see `TempoHeader.digitTune.test.tsx`).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { CockpitHeader } from './CockpitHeader'
import { setFrequency } from '../api'
import { pushToast } from '../toast'
import { setZeroLowerDigitsMirror } from '../features/zeroLowerDigits'
import type { AppSnapshot } from '../types'

// 20 m only, 14.000–14.350 MHz — a compact band gate, same stub the hook's own suite uses.
vi.mock('../band', () => ({
  bandLabelForMhz: (mhz: number) => (mhz >= 14 && mhz <= 14.35 ? '20m' : null),
  bandRangeForLabel: (label: string) => (label === '20m' ? { lo: 14, hi: 14.35 } : null),
}))
vi.mock('../api', () => ({ setFrequency: vi.fn(() => Promise.resolve(null)) }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

const mockSetFreq = setFrequency as unknown as ReturnType<typeof vi.fn>
const mockToast = pushToast as unknown as ReturnType<typeof vi.fn>

const snapWith = (over: Record<string, unknown> = {}) =>
  ({
    radio: {
      dialMhz: 14.074,
      catOk: true,
      sideband: 'USB',
      transmitting: false,
      txEnabled: false,
      tuning: false,
      txAllowed: true,
      ...over,
    },
  }) as unknown as AppSnapshot

function mount(props: Record<string, unknown> = {}, snap = snapWith()) {
  return render(
    <CockpitHeader
      snap={snap}
      modeIndicator={<span>CW</span>}
      bandControl={<span>20m</span>}
      onCommitDial={() => {}}
      {...props}
    />,
  )
}

/** Wheel one notch UP over `el` — a real bubbling, cancelable native event, because that is the
 *  only kind the hook's non-passive listener sees. */
function wheelUp(el: Element): WheelEvent {
  const e = new WheelEvent('wheel', { deltaY: -100, cancelable: true, bubbles: true })
  el.dispatchEvent(e)
  return e
}

const digit = (root: ParentNode, decade: number) =>
  root.querySelector(`[data-decade="${decade}"]`) as Element

describe('per-digit wheel tuning on the shared main dial', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetFreq.mockClear()
    mockToast.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('one notch on the 1 kHz digit moves 1 kHz — ONE CAT write, not digit + selected step', () => {
    // The double-handling shape would produce 14.0751 (digit) then 14.0741 (uniform), two writes.
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    wheelUp(digit(container, 3))
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.075, 6)
  })

  it('carries like a real VFO — 14.1990 + one notch on the kHz digit = 14.2000', () => {
    const { container } = mount(
      { digitTune: true, wheelTune: true, wheelStepHz: 100 },
      snapWith({ dialMhz: 14.199 }),
    )
    wheelUp(digit(container, 3))
    vi.advanceTimersByTime(120)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.2, 6)
  })

  it('every digit is live, MHz included — one notch on the 1 MHz digit moves 1 MHz', () => {
    // The operator chose the powerful option over the safe one: no modifier key, all digits live.
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    wheelUp(digit(container, 6))
    vi.advanceTimersByTime(120)
    // ⚠️ CHANGED 2026-08-05. 15.074 is off the band plan, and this USED to assert that the whole
    // notch was thrown away (`mockSetFreq` never called) while a toast named 15.0740. That was
    // the F3 defect from the per-digit adversarial pass: a flick toward the edge moved the dial
    // NOWHERE, while the same notch delivered slowly moved it. A real VFO stops AT the edge.
    // The dial now goes to 14.3500 and the toast names where it stopped, not a frequency the
    // radio never visited. The operator's condition — the edge is never silent — is unchanged
    // and still asserted.
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.35, 6)
    // ⚠️ SEVERITY CHANGED 2026-08-13, and the reason is the ruling that listening off the ham
    // bands is first-class. When this line was written the wheel REFUSED an off-plan target,
    // so `error` described what had happened. It no longer refuses — the dial still stops AT
    // the edge (the runaway guard, asserted above), but one more deliberate notch goes past it,
    // and calling a reachable destination an error announced a failure that did not occur
    // (`error` is also routed to the assertive live region, so it was spoken). The operator's
    // condition — the edge is never silent, and it is NAMED — is unchanged and still asserted.
    expect(mockToast).toHaveBeenCalledTimes(1)
    expect(String(mockToast.mock.calls[0][0])).toContain('14.3500')
    expect(mockToast.mock.calls[0][1]).toBe('info')
  })

  it('names the EDGE, not just the refusal — the condition was that the edge is visible', () => {
    // "You cannot go to 15.0740" leaves the operator guessing where the wall is. Carry walked
    // him off the TOP of 20 m, so say where the top is.
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    wheelUp(digit(container, 6))
    vi.advanceTimersByTime(120)
    const msg = String(mockToast.mock.calls[0][0])
    expect(msg).toContain('20m')
    expect(msg).toContain('14.3500') // the edge he hit — and, since the clamp, where he now IS
  })

  it('names the LOWER edge when carry walks off the bottom', () => {
    const { container } = mount(
      { digitTune: true, wheelTune: true, wheelStepHz: 100 },
      snapWith({ dialMhz: 14.05 }),
    )
    const e = new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true }) // DOWN
    digit(container, 5)!.dispatchEvent(e) // −100 kHz → 13.950
    vi.advanceTimersByTime(120)
    expect(String(mockToast.mock.calls[0][0])).toContain('14.0000')
  })

  it('the NON-digit parts of the readout still tune by the SELECTED step — nothing removed', () => {
    // The '.', the MHz unit and the band chip. This is the shipped "scroll anywhere on the
    // readout" behavior that Phone and CW have today; per-digit is additive to it.
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    wheelUp(container.querySelector('.readout-unit')!)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.0741, 6) // the 100 Hz selector step
  })

  it('the selected step still drives the readout wheel when it changes — the selector is untouched', () => {
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 5000 })
    // #273: the first notch at the selected step rounds to it (14.074 → 14.075 at 5 kHz), and the
    // next is one whole 5 kHz step. Only a 5 kHz step lands on 14.080 — a 100 Hz step would give
    // 14.0742 — so the selector still drives this wheel.
    wheelUp(container.querySelector('.readout-unit')!)
    wheelUp(container.querySelector('.readout-unit')!)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.08, 6)
  })

  it('WITHOUT uniform wheel-tune (Operate/RTTY/SSTV) only the digits claim the wheel', () => {
    const { container } = mount({ digitTune: true, wheelTune: false, wheelStepHz: 100 })
    // A digit tunes…
    wheelUp(digit(container, 4))
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.084, 6) // +10 kHz
    // …and everything else gives the page its scroll back, untouched.
    mockSetFreq.mockClear()
    const e = wheelUp(container.querySelector('.readout-unit')!)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(false)
  })

  it('WITHOUT digitTune the readout has no digit regions at all (the excluded surfaces)', () => {
    const { container } = mount({ wheelTune: true, wheelStepHz: 100 })
    expect(container.querySelectorAll('[data-decade]')).toHaveLength(0)
    wheelUp(container.querySelector('.readout-val')!)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.0741, 6) // unchanged uniform behavior
  })
})

describe('the wheel may never move the VFO under a live transmitter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetFreq.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  // A 100 Hz creep during an over was nearly invisible; a 1 MHz digit notch is an off-frequency
  // emission on someone else's allocation, and on the engine side a band change during an over
  // halts it. The gate is the same one the scope wheel uses — never weakened, and widened to the
  // keyed tune carrier, which `transmitting` alone does not cover.
  for (const [what, over] of [
    ['CAT is down', { catOk: false }],
    ['a slot TX is on the air', { transmitting: true }],
    ['a tune carrier is keyed', { tuning: true }],
    // ⭐ THE FIVE THE OLD GATE WAS BLIND TO. `!transmitting && !tuning` reimplemented
    // `Engine::tx_owner()` and knew 2 of its 7 owners: `transmitting` is written ONLY by the
    // FT slot-TX path, so a held mic key, the voice keyer, CW, RTTY and SSTV all read as
    // "transmitter free". The soundcard modes are covered by accident downstream via
    // `tx_until_ms`; MANUAL PTT IS DELIBERATELY NOT ("a section/mode change must always reach
    // the rig"), so nothing backstopped this and one notch on the 1 MHz digit moved the VFO —
    // and could carry across a band edge, which halts the over and re-commands mode — under a
    // keyed transmitter.
    ['the mic PTT is held', { txBusyReason: 'Mic PTT is held — release it first' }],
    ['the voice keyer is playing', { txBusyReason: 'A voice message is transmitting — stop it first' }],
    ['CW is sending', { txBusyReason: 'CW is sending — stop it first' }],
    ['RTTY is transmitting', { txBusyReason: 'RTTY is transmitting — stop it first' }],
    ['SSTV is transmitting', { txBusyReason: 'An SSTV image is transmitting — stop it first' }],
  ] as const) {
    it(`refuses a digit notch while ${what}`, () => {
      const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 }, snapWith(over))
      const d = digit(container, 3)
      // CAT-down also drops the editor, but the digits must still render — the readout is not
      // allowed to change shape under the operator just because the rig went quiet.
      expect(d).not.toBeNull()
      wheelUp(d)
      vi.advanceTimersByTime(120)
      expect(mockSetFreq).not.toHaveBeenCalled()
    })
  }
})

describe('the keyboard equivalent reaches the same coalescer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetFreq.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('↑ on the readout spins the selected digit through the WHEEL’s target', () => {
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    const readout = container.querySelector('[role="button"]')!
    // The first ← only selects the default (100 Hz); two more walk up to the 10 kHz digit.
    for (let i = 0; i < 3; i++) fireEvent.keyDown(readout, { key: 'ArrowLeft' })
    fireEvent.keyDown(readout, { key: 'ArrowUp' })
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.084, 6) // +10 kHz
  })
})

describe('fldigi-style digit clicks reach the same coalescer and the same gates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetFreq.mockClear()
    mockToast.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  /** Click the top (`up`) or bottom half of `el` — jsdom lays nothing out, so the box is given. */
  const clickHalf = (el: Element, up: boolean) => {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 40, height: 40, left: 0, right: 10, width: 10, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.click(el, { clientY: up ? 5 : 35 })
  }

  it('a click on the top half of the 1 kHz digit moves 1 kHz up; the bottom half, down', () => {
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    clickHalf(digit(container, 3), true)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.075, 6)
    clickHalf(digit(container, 3), false)
    clickHalf(digit(container, 3), false)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq.mock.calls[mockSetFreq.mock.calls.length - 1][0]).toBeCloseTo(14.073, 6)
  })

  it('stops at the band edge and names it, exactly as the wheel does', () => {
    const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 })
    clickHalf(digit(container, 6), true) // +1 MHz from 14.074 → parks at 14.350
    vi.advanceTimersByTime(120)
    expect(mockSetFreq.mock.calls[0][0]).toBeCloseTo(14.35, 6)
    expect(String(mockToast.mock.calls[0][0])).toContain('14.3500')
  })

  for (const [what, over] of [
    ['a slot TX is on the air', { transmitting: true }],
    ['a tune carrier is keyed', { tuning: true }],
    ['RTTY is transmitting', { txBusyReason: 'RTTY is transmitting — stop it first' }],
  ] as const) {
    it(`refuses a digit click while ${what}`, () => {
      const { container } = mount({ digitTune: true, wheelTune: true, wheelStepHz: 100 }, snapWith(over))
      clickHalf(digit(container, 3), true)
      vi.advanceTimersByTime(120)
      expect(mockSetFreq).not.toHaveBeenCalled()
    })
  }
})

// THE 10 Hz DIGIT, AND ZEROING THE DIGITS BELOW THE ONE STEPPED (#647).
describe('the 10 Hz digit and the "zero the lower digits" option', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockSetFreq.mockClear()
    setZeroLowerDigitsMirror(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setZeroLowerDigitsMirror(false)
    cleanup()
  })
  const wheelDown = (el: Element) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true }))
  /** jsdom lays nothing out, so the digit's box is given: 40 px tall. */
  const click = (el: Element, half: 'top' | 'bottom') => {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 140, height: 40, left: 0, right: 10, width: 10, x: 0, y: 100, toJSON: () => ({}) })
    fireEvent.click(el, { clientY: half === 'top' ? 110 : 130 })
  }
  const arrow = (root: ParentNode, ...keys: string[]) =>
    keys.forEach((key) => fireEvent.keyDown(root.querySelector('.readout')!, { key }))
  const sent = () => {
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).toHaveBeenCalledTimes(1)
    return Math.round(mockSetFreq.mock.calls[0][0] * 1e6)
  }
  const at = (dialMhz: number, over: Record<string, unknown> = {}) =>
    mount({ digitTune: true, wheelTune: true, wheelStepHz: 100, ...over }, snapWith({ dialMhz })).container

  it('shows a 10 Hz digit, and one notch or click on it is 10 Hz', () => {
    const c = at(14.07412)
    expect(c.querySelector('.readout-val')?.textContent).toBe('14.07412')
    wheelUp(digit(c, 1))
    expect(sent()).toBe(14_074_130)
    cleanup()
    mockSetFreq.mockClear()
    click(digit(at(14.07412), 1), 'bottom')
    expect(sent()).toBe(14_074_110)
  })

  // [what, from, act, off (as shipped), on]
  const CASES: [string, number, (c: HTMLElement) => void, number, number][] = [
    ['a click up on 1 kHz', 14.07412, (c) => click(digit(c, 3), 'top'), 14_075_120, 14_075_000],
    ['a click down on 1 kHz', 14.07412, (c) => click(digit(c, 3), 'bottom'), 14_073_120, 14_073_000],
    ['a notch up on 10 kHz', 14.07412, (c) => void wheelUp(digit(c, 4)), 14_084_120, 14_080_000],
    ['a notch down on 10 kHz', 14.07412, (c) => void wheelDown(digit(c, 4)), 14_064_120, 14_060_000],
    // The digit of the selected step rounds to that step first with the option off (#273).
    ['a notch down on the selected step’s digit', 14.07412, (c) => void wheelDown(digit(c, 2)), 14_074_100, 14_074_000],
    ['the arrows on 1 kHz', 14.07412, (c) => arrow(c, 'ArrowLeft', 'ArrowLeft', 'ArrowUp'), 14_075_120, 14_075_000],
    ['two clicks on 1 kHz', 14.07412, (c) => { click(digit(c, 3), 'top'); click(digit(c, 3), 'top') }, 14_076_120, 14_076_000],
    // The digits on screen decide, not the few Hz under them: 14.074996 reads 14.07500.
    ['a dial between two 10 Hz steps', 14.074996, (c) => click(digit(c, 2), 'top'), 14_075_096, 14_075_100],
  ]
  it.each(CASES)('%s: the lower digits stay when it is off', (_, from, act, off) => {
    act(at(from))
    expect(sent()).toBe(off)
  })
  it.each(CASES)('%s: the lower digits are 0 when it is on', (_, from, act, __, on) => {
    setZeroLowerDigitsMirror(true)
    act(at(from))
    expect(sent()).toBe(on)
  })

  it('on, a notch with Shift is ten of the digit, and only the digits below it go to 0', () => {
    setZeroLowerDigitsMirror(true)
    const e = new WheelEvent('wheel', { deltaY: -100, shiftKey: true, cancelable: true, bubbles: true })
    digit(at(14.20532), 3).dispatchEvent(e)
    expect(sent()).toBe(14_215_000)
  })

  it('on, the wheel off the digits still tunes by the selected step', () => {
    setZeroLowerDigitsMirror(true)
    wheelUp(at(14.07412, { wheelStepHz: 500 }).querySelector('.readout-unit')!)
    expect(sent()).toBe(14_074_500)
  })

  // No road sends 0 MHz or less: the step is not taken, as the tuning buttons do not take it.
  const ROADS: [string, (c: HTMLElement, decade: number) => void][] = [
    ['wheel', (c, d) => void wheelDown(digit(c, d))],
    ['click', (c, d) => click(digit(c, d), 'bottom')],
    // The first ← chooses the 100 Hz digit; from there it is one key per digit.
    ['arrow key', (c, d) => arrow(c, 'ArrowLeft', ...Array<string>(Math.abs(d - 2)).fill(d > 2 ? 'ArrowLeft' : 'ArrowRight'), 'ArrowDown')],
  ]
  for (const zeroing of [false, true])
    for (const [road, down] of ROADS)
      it.each([1, 2, 3, 4, 5, 6, 7])(`the ${road} never steps to 0 or less, zeroing ${zeroing ? 'on' : 'off'}: digit 10^%i`, (d) => {
        setZeroLowerDigitsMirror(zeroing)
        const step = 10 ** d / 1e6
        // The 10 MHz digit is only drawn from 10 MHz up; the others also stand on a dial below their own value. Zeroed, one and a half
        // of the digit lands on 0 too (not at 10 Hz: 15 Hz reads as 20).
        const refused = [step, ...(d < 7 ? [step / 2] : []), ...(zeroing && d > 1 ? [step * 1.5] : [])]
        for (const from of refused) {
          down(at(from), d)
          vi.advanceTimersByTime(120)
          expect(mockSetFreq.mock.calls, `from ${from}`).toEqual([])
          cleanup()
        }
        // The control: from twice the digit's value the same step is sent.
        down(at(step * 2), d)
        expect(sent()).toBe(10 ** d)
      })

  it('a wheel on the readout’s unit never steps to 0 either, and the next step up goes on from the dial', () => {
    const c = at(0.0001)
    wheelDown(c.querySelector('.readout-unit')!)
    vi.advanceTimersByTime(120)
    expect(mockSetFreq).not.toHaveBeenCalled()
    wheelUp(c.querySelector('.readout-unit')!)
    expect(sent()).toBe(200)
  })
})
