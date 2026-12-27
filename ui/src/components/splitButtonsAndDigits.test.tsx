// @vitest-environment jsdom
//
// THE SPLIT BUTTONS AND VFO B'S DIGITS ON ONE SPLIT (#647). Both write the transmit dial, so each has to go on from
// the split that is set, whoever set it: the other one, a spot, Remote or the radio. A button that went on from its own
// old offset sent the transmitter back; a burst of digit steps that went on from its own old target did the same.
// On a satellite pass Nexus steers that dial (`splitUplinkSteered`), and there neither moves it. The buttons count from
// the receive dial, the bird's downlink there: a press put the transmitter on the downlink's band.
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { VfoBPanel } from './VfoBPanel'
import { SplitControl } from './SplitControl'
import { setFrequency, setSplit } from '../api'
import { pushToast } from '../toast'
import { setZeroLowerDigitsMirror } from '../features/zeroLowerDigits'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({ setSplit: vi.fn(), setFrequency: vi.fn(async () => null) }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

type Radio = AppSnapshot['radio']
const RIG = {
  dialMhz: 14.2, band: '20m', sideband: 'USB', catOk: true, splitTxMhz: 14.205, transmitting: false, tuning: false, rigKeyed: false,
  txBusyReason: null, txAllowed: true,
} as unknown as Radio
const split = vi.mocked(setSplit)
/** What the station says next, by anyone's hand. */
let push: (p: Partial<Radio>) => void = () => {}
function Host({ over = {}, sensitivity }: { over?: Partial<Radio>; sensitivity?: number }) {
  const [radio, setRadio] = useState<Radio>({ ...RIG, ...over } as Radio)
  push = (p) => act(() => setRadio((r) => ({ ...r, ...p }) as Radio))
  const onSnap = (s: AppSnapshot) => s && setRadio((r) => ({ ...r, ...s.radio }) as Radio)
  return (
    <>
      <SplitControl snap={{ radio }} onSnap={onSnap} onError={(m) => pushToast(m, 'error')} />
      <VfoBPanel radio={radio} splitMode="USB" onSnap={onSnap} wheelSensitivity={sensitivity}><i /></VfoBPanel>
    </>
  )
}
const digit = (d: number) => document.querySelector(`.radio-vfo-read [data-decade="${d}"]`)!
const click = (d: number, half: 'top' | 'bottom') => {
  const el = digit(d)
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 140, height: 40, left: 0, right: 10, width: 10, x: 0, y: 100, toJSON: () => ({}) })
  fireEvent.click(el, { clientY: half === 'top' ? 110 : 130 })
}
const notch = (d: number, up = true, init: WheelEventInit = {}) => fireEvent.wheel(digit(d), { deltaY: up ? -100 : 100, deltaMode: 0, ...init })
const arrowUp = () => {
  const dial = document.querySelector('.radio-vfo-read [role="button"]')!
  fireEvent.keyDown(dial, { key: 'ArrowLeft' })
  fireEvent.keyDown(dial, { key: 'ArrowUp' })
}
const later = async (ms = 130) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const press = (name: '+' | '−' | 'SPLIT') => fireEvent.click(screen.getByRole('button', { name }))
/** What was asked of the station, in whole Hz. */
const sent = () => split.mock.calls.map(([mhz]) => (mhz == null ? null : Math.round(mhz * 1e6)))
const readout = () => document.querySelector('.ph-split-amt')!.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  split.mockImplementation(async (mhz) => ({ radio: { splitTxMhz: mhz } }) as unknown as AppSnapshot)
  setZeroLowerDigitsMirror(false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  setZeroLowerDigitsMirror(false)
})

describe('the Split buttons go on from the split that is set, whoever set it', () => {
  it('after VFO B’s digits: 14.200, +5, the digits to 14.215, then +', async () => {
    render(<Host />)
    expect(readout()).toBe('+5')
    click(4, 'top')
    await later()
    expect(readout()).toBe('+15')
    press('+')
    await later()
    expect(sent()).toEqual([14_215_000, 14_216_000])
    expect(readout()).toBe('+16')
  })

  it.each<[string, Partial<Radio>, number, string]>([
    ['a spot, Remote or the radio moves it up', { splitTxMhz: 14.21 }, 14_211_000, '+10'],
    ['…or below the dial', { splitTxMhz: 14.19 }, 14_191_000, '-10'],
    ['…to a frequency between two kHz', { splitTxMhz: 14.21532 }, 14_216_320, '+15'],
    ['the dial moves under a standing split', { dialMhz: 14.202 }, 14_206_000, '+3'],
    ['a change waits for the key to go up', { splitWaiting: { txMhz: 14.225 } }, 14_226_000, '+25…'],
  ])('%s', async (_name, change, next, shown) => {
    render(<Host />)
    push(change)
    expect(readout()).toBe(shown)
    press('+')
    expect(sent()).toEqual([next])
  })

  it('quick presses add up, also before the station has answered', async () => {
    const answers: (() => void)[] = []
    split.mockImplementation((mhz) => new Promise((r) => answers.push(() => r({ radio: { splitTxMhz: mhz } } as unknown as AppSnapshot))))
    render(<Host />)
    press('+')
    press('+')
    // An old picture arrives between the presses, then the first answer: neither is taken for the split asked for.
    push({ splitTxMhz: 14.2051 })
    press('+')
    await act(async () => answers[0]())
    press('+')
    expect(sent()).toEqual([14_206_000, 14_207_000, 14_208_000, 14_209_000])
    for (const a of answers.slice(1)) await act(async () => a())
    expect(readout()).toBe('+9')
  })

  it('a split set further out than the buttons reach is not pulled in by a press outwards', async () => {
    render(<Host over={{ dialMhz: 14.1, splitTxMhz: 14.25 }} />)
    press('+')
    expect(sent()).toEqual([])
    press('−')
    expect(sent()).toEqual([14_249_000])
  })

  it('…and with split off the next offset is still one of theirs', () => {
    render(<Host over={{ dialMhz: 435.64, splitTxMhz: 145.96 }} />)
    push({ dialMhz: 14.2, splitTxMhz: null })
    press('+')
    expect(readout()).toBe('-90')
    expect(sent()).toEqual([])
  })

  it('and inside their reach they still stop at 90 kHz', async () => {
    render(<Host over={{ dialMhz: 14.1, splitTxMhz: 14.1895 }} />)
    press('+')
    await later()
    press('+')
    await later()
    expect(sent()).toEqual([14_190_000])
  })
})

describe('a burst of digit steps goes on from the split as it is now', () => {
  it('something else moves it between two notches', async () => {
    render(<Host />)
    notch(1)
    await later(200)
    push({ splitTxMhz: 14.21 })
    notch(1)
    await later()
    expect(sent()).toEqual([14_205_010, 14_210_010])
  })

  it('the + button moves it between two notches', async () => {
    render(<Host />)
    notch(1)
    await later(200)
    press('+')
    await later(10)
    notch(1)
    await later()
    expect(sent()).toEqual([14_205_010, 14_206_010, 14_206_020])
  })

  it('something else moves it back to where the burst began', async () => {
    render(<Host />)
    notch(3)
    await later(200)
    push({ splitTxMhz: 14.205 })
    notch(1)
    await later()
    expect(sent()).toEqual([14_206_000, 14_205_010])
  })

  it('a step not sent yet when it moves is not sent', async () => {
    render(<Host />)
    notch(1)
    push({ splitTxMhz: 14.21 })
    await later()
    expect(sent()).toEqual([])
  })

  it('the burst’s own answers, late ones too, do not break it', async () => {
    const answers: (() => void)[] = []
    split.mockImplementation((mhz) => new Promise((r) => answers.push(() => r({ radio: { splitTxMhz: mhz } } as unknown as AppSnapshot))))
    render(<Host />)
    for (let i = 0; i < 3; i++) {
      notch(1)
      await later()
    }
    await act(async () => answers[0]())
    notch(1)
    await later()
    expect(sent()).toEqual([14_205_010, 14_205_020, 14_205_030, 14_205_040])
  })
})

describe('where a step on VFO B starts and how far it goes', () => {
  it('from the split that waits for the key to go up, not from the one shown', async () => {
    render(<Host over={{ splitWaiting: { txMhz: 14.225 } }} />)
    click(3, 'top')
    await later()
    expect(sent()).toEqual([14_226_000])
  })

  it('with Shift, ten of the digit, and with zeroing on only the digits below it go to 0', async () => {
    setZeroLowerDigitsMirror(true)
    render(<Host over={{ splitTxMhz: 14.20532 }} />)
    notch(3, true, { shiftKey: true })
    await later()
    expect(sent()).toEqual([14_215_000])
  })

  it('by the wheel sensitivity in Settings: at half, one step takes two notches', async () => {
    render(<Host sensitivity={0.5} />)
    notch(3)
    await later()
    expect(sent()).toEqual([])
    notch(3)
    await later()
    expect(sent()).toEqual([14_206_000])
  })

  it('never to 0 MHz or less', async () => {
    render(<Host over={{ dialMhz: 0.5, splitTxMhz: 0.5 }} />)
    click(6, 'bottom')
    notch(6, false)
    await later()
    expect(sent()).toEqual([])
  })
})

describe('a satellite pass: Nexus steers VFO B', () => {
  const WHY = 'Nexus steers VFO B for the satellite you picked, so its digits and SPLIT − and + do not move it.'
  const PASS = { dialMhz: 435.64, band: '70cm', splitTxMhz: 145.96, splitUplinkSteered: true } as Partial<Radio>
  it.each<[string, () => void]>([
    ['a click', () => click(3, 'top')],
    ['a notch', () => void notch(1)],
    ['the arrow keys', arrowUp],
  ])('%s sends nothing and says why', async (_name, step) => {
    render(<Host over={PASS} />)
    step()
    await later(500)
    expect(sent()).toEqual([])
    expect(setFrequency).not.toHaveBeenCalled()
    expect(vi.mocked(pushToast).mock.calls.map(([m]) => m)).toEqual([WHY])
    expect(document.querySelector('.radio-vfo-read .readout')!.getAttribute('title')).toBe(WHY)
  })

  it('a spin of the wheel says it once, and a notch beside the digits says nothing', async () => {
    render(<Host over={PASS} />)
    fireEvent.wheel(document.querySelector('.radio-vfo-read .readout-unit')!, { deltaY: -100 })
    expect(pushToast).not.toHaveBeenCalled()
    for (let i = 0; i < 20; i++) {
      notch(1)
      await later(50)
    }
    expect(pushToast).toHaveBeenCalledTimes(1)
  })

  it('a step made as the pass begins is not sent', async () => {
    render(<Host />)
    click(3, 'top')
    push({ splitUplinkSteered: true })
    await later()
    expect(sent()).toEqual([])
  })

  it('the station’s own refusal, for a pass this screen had not heard of, is said in the same words', async () => {
    split.mockRejectedValueOnce('splitSteered')
    render(<Host />)
    click(3, 'top')
    await later()
    expect(sent()).toEqual([14_206_000])
    expect(vi.mocked(pushToast).mock.calls).toEqual([[WHY, 'error']])
  })

  const BIRDS: [string, Partial<Radio>][] = [
    ['a two-band bird', PASS],
    ['a same-band bird', { ...PASS, dialMhz: 145.8, band: '2m', splitTxMhz: 144.49 } as Partial<Radio>],
    ['a bird waiting for an over to end', { ...PASS, splitTxMhz: null, splitWaiting: { txMhz: 145.96 } } as Partial<Radio>],
  ]
  it.each(BIRDS)('Split − and + send nothing and say why: %s', async (_name, bird) => {
    render(<Host over={bird} />)
    const at = readout()
    for (const name of ['−', '+'] as const) {
      vi.mocked(pushToast).mockClear()
      press(name)
      await later()
      expect(split).not.toHaveBeenCalled()
      expect(vi.mocked(pushToast).mock.calls).toEqual([[WHY, 'error']])
      expect(readout()).toBe(at)
      expect(screen.getByRole('button', { name }).getAttribute('title')).toBe(WHY)
    }
  })

  it('with a split of the operator’s own standing before the pass, they send nothing either', async () => {
    render(<Host />)
    push(PASS)
    press('+')
    await later()
    press('−')
    await later()
    expect(split).not.toHaveBeenCalled()
    expect(pushToast).toHaveBeenCalledTimes(2)
  })

  it.each(BIRDS)('SPLIT itself still turns the split off: %s', async (_name, bird) => {
    render(<Host over={bird} />)
    press('SPLIT')
    await later()
    expect(split.mock.calls).toEqual([[null]])
    expect(pushToast).not.toHaveBeenCalled()
  })

  it('a press on a screen that had not heard of the pass is refused by the station, in the same words', async () => {
    split.mockRejectedValueOnce('splitSteered')
    render(<Host />)
    press('+')
    await later()
    expect(sent()).toEqual([14_206_000])
    expect(vi.mocked(pushToast).mock.calls).toEqual([[WHY, 'error']])
    expect(readout()).toBe('+5')
  })

  it('SPLIT on asks as SPLIT, and − and + and a digit say what they are: the station then never takes one for SPLIT on', async () => {
    render(<Host />)
    press('+')
    await later()
    click(3, 'top')
    await later()
    press('SPLIT')
    await later()
    press('SPLIT')
    await later()
    expect(split.mock.calls.map(([mhz, step]) => [mhz == null, step])).toEqual([
      [false, 'button'], [false, 'digit'], [true, undefined], [false, undefined],
    ])
  })

  it('SPLIT off says that transmit is locked on the downlink, where the station says so', async () => {
    const LOCK = "TX locked — SPLIT is off, so the radio would transmit on the satellite's downlink. Turn SPLIT on to go back to the uplink."
    split.mockResolvedValueOnce({ radio: { splitTxMhz: null, splitUplinkSteered: undefined, txAllowed: false, txOnDownlink: true } } as unknown as AppSnapshot)
    render(<Host over={PASS} />)
    press('SPLIT')
    await later()
    expect(vi.mocked(pushToast).mock.calls).toEqual([[LOCK, 'error']])
  })

  it('SPLIT on refused for want of an uplink says so', async () => {
    split.mockRejectedValueOnce('splitNoUplink')
    render(<Host over={{ dialMhz: 435.64, splitTxMhz: null }} />)
    press('SPLIT')
    await later()
    expect(vi.mocked(pushToast).mock.calls).toEqual([
      ['Split not set: Nexus knows no uplink for this satellite channel, and this split would be on its downlink.', 'error'],
    ])
  })

  // The offset of before the pass, on every way out of it. +7, so that it is not the first one.
  it.each<[string, Partial<Radio>[]]>([
    ['SPLIT off, then the pass over', [{ splitTxMhz: null, splitUplinkSteered: undefined }, { dialMhz: 14.25 }]],
    ['the satellite let go, then split off', [{ splitUplinkSteered: undefined }, { dialMhz: 14.25, splitTxMhz: null }]],
    ['off and on again during the pass', [{ splitTxMhz: null, splitUplinkSteered: undefined }, PASS, { dialMhz: 14.25, splitTxMhz: null, splitUplinkSteered: undefined }]],
  ])('after the pass SPLIT asks for the offset of before it: %s', async (_name, steps) => {
    render(<Host over={{ splitTxMhz: 14.207 }} />)
    push(PASS)
    for (const step of steps) push(step)
    expect(readout()).toBe('+7')
    press('SPLIT')
    await later()
    expect(sent()).toEqual([14_257_000])
  })

  it('a late digit the station dropped says nothing, and the next step starts from the split that stands', async () => {
    split.mockRejectedValueOnce('splitStepDropped')
    render(<Host />)
    notch(3)
    await later()
    notch(3)
    await later()
    expect(pushToast).not.toHaveBeenCalled()
    expect(sent()).toEqual([14_206_000, 14_206_000])
  })

  it('the pass over, the buttons step again', async () => {
    render(<Host over={PASS} />)
    push({ dialMhz: 14.2, splitTxMhz: 14.205, splitUplinkSteered: undefined })
    press('+')
    await later()
    expect(sent()).toEqual([14_206_000])
  })

  it('the pass over, the digits step again', async () => {
    render(<Host over={PASS} />)
    push({ dialMhz: 14.2, splitTxMhz: 14.205, splitUplinkSteered: undefined })
    click(3, 'top')
    await later()
    expect(sent()).toEqual([14_206_000])
  })
})
