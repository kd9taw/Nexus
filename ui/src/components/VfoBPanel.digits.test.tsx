// @vitest-environment jsdom
//
// VFO B'S DIGITS IN SPLIT (#647): they are the frequency the radio transmits on, so a step on one goes the way of the
// Split buttons (`set_split`: the licence check, the VFO lock, the wait for an over to end are the station's there) and
// never the way of the dial (`set_frequency`). Nothing is sent while anything is keyed, nor when keying or the end of
// the split comes between the step and the send. With split off the digits are a reading and do nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { VfoBPanel } from './VfoBPanel'
import { setFrequency, setSplit } from '../api'
import { pushToast } from '../toast'
import { setZeroLowerDigitsMirror } from '../features/zeroLowerDigits'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({ setSplit: vi.fn(), setFrequency: vi.fn(async () => null) }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))

type Radio = AppSnapshot['radio']
const RIG = {
  dialMhz: 14.2, band: '20m', sideband: 'USB', catOk: true, splitTxMhz: 14.20532, transmitting: false, tuning: false, rigKeyed: false,
  txBusyReason: null, txAllowed: true,
} as unknown as Radio
const split = vi.mocked(setSplit)
const onSnap = vi.fn()
const panel = (over: Partial<Radio> = {}) => (
  <VfoBPanel radio={{ ...RIG, ...over } as Radio} splitMode="USB" onSnap={onSnap}>
    <i />
  </VfoBPanel>
)
const digit = (decade: number) => document.querySelector(`.radio-vfo-read [data-decade="${decade}"]`)!
/** jsdom lays nothing out, so the digit's box is given: 40 px tall. */
const click = (decade: number, half: 'top' | 'bottom') => {
  const el = digit(decade)
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 140, height: 40, left: 0, right: 10, width: 10, x: 0, y: 100, toJSON: () => ({}) })
  fireEvent.click(el, { clientY: half === 'top' ? 110 : 130 })
}
const notch = (decade: number, up = true) => fireEvent.wheel(digit(decade), { deltaY: up ? -100 : 100, deltaMode: 0 })
const later = async (ms = 130) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const sent = () => split.mock.calls.map(([mhz]) => mhz)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  split.mockResolvedValue({ after: 'split' } as unknown as AppSnapshot)
  setZeroLowerDigitsMirror(false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  setZeroLowerDigitsMirror(false)
})

describe('split on: a step on a VFO B digit moves the transmit dial, by the road of the Split buttons', () => {
  const arrow = (decade: number, key: string) => {
    const dial = document.querySelector('.radio-vfo-read [role="button"]')!
    fireEvent.keyDown(dial, { key: 'ArrowLeft' }) // selects the 100 Hz digit
    for (let d = 2; d < decade; d++) fireEvent.keyDown(dial, { key: 'ArrowLeft' })
    fireEvent.keyDown(dial, { key })
  }
  it.each<[string, () => void, number]>([
    ['a click on the top half of 1 kHz', () => click(3, 'top'), 14.20632],
    ['a click on the bottom half of 1 kHz', () => click(3, 'bottom'), 14.20432],
    ['a click on the 10 Hz digit', () => click(1, 'top'), 14.20533],
    ['a notch up on 10 kHz', () => void notch(4), 14.21532],
    ['a notch down on 100 Hz', () => void notch(2, false), 14.20522],
    ['the arrow keys on 1 kHz', () => arrow(3, 'ArrowUp'), 14.20632],
    ['three quick clicks, one send', () => { click(3, 'top'); click(3, 'top'); click(3, 'top') }, 14.20832],
  ])('%s', async (_name, step, to) => {
    render(panel())
    step()
    await later()
    expect(sent()).toEqual([to])
    expect(onSnap).toHaveBeenCalledWith({ after: 'split' })
    expect(setFrequency).not.toHaveBeenCalled()
  })

  it('with "Zero the lower digits" on, the digits below the one stepped are 0', async () => {
    setZeroLowerDigitsMirror(true)
    render(panel())
    click(3, 'top')
    await later()
    expect(sent()).toEqual([14.206])
  })

  it('a notch beside the digits is the page’s own scroll, and Enter types nothing', async () => {
    render(panel())
    expect(fireEvent.wheel(document.querySelector('.radio-vfo-read .readout-unit')!, { deltaY: -100 })).toBe(true)
    fireEvent.keyDown(document.querySelector('.radio-vfo-read [role="button"]')!, { key: 'Enter' })
    await later()
    expect(document.querySelector('.radio-vfo-read input')).toBeNull()
    expect(sent()).toEqual([])
  })
})

const KEYED: [string, Partial<Radio>][] = [
  ['an over', { transmitting: true }],
  ['the transmitter held', { txBusyReason: 'Voice keyer' }],
  ['keyed at the radio', { rigKeyed: true }],
  ['the tune carrier', { tuning: true }],
  ['CAT down', { catOk: false }],
]
describe('nothing is sent into a key', () => {
  it.each(KEYED)('%s: a click, a notch and the arrows send nothing', async (_name, over) => {
    render(panel(over))
    click(3, 'top')
    notch(3)
    const dial = document.querySelector('.radio-vfo-read .readout')!
    fireEvent.keyDown(dial, { key: 'ArrowUp' })
    await later()
    expect(sent()).toEqual([])
    expect(setFrequency).not.toHaveBeenCalled()
  })

  it.each<[string, Partial<Radio>]>([...KEYED, ['split off', { splitTxMhz: null }], ['split off, asked and waiting', { splitWaiting: { txMhz: null } }]])(
    '%s between the step and the send: nothing goes out, then or later',
    async (_name, over) => {
      const { rerender } = render(panel())
      click(3, 'top')
      await later(60)
      rerender(panel(over))
      await later(200)
      rerender(panel())
      await later(500)
      expect(sent()).toEqual([])
    },
  )
})

describe('split off: VFO B is a reading', () => {
  it.each<[string, Partial<Radio>]>([
    ['the radio’s own VFO B', { vfoB: { mhz: 14.1, mode: 'USB', unreadable: false } }],
    ['no reading', {}],
  ])('%s: no digit to step', async (_name, over) => {
    render(panel({ splitTxMhz: null, ...over }))
    const read = document.querySelector('.radio-vfo-read')!
    expect(read.querySelector('[data-decade]')).toBeNull()
    expect(read.querySelector('[role="button"]')).toBeNull()
    fireEvent.click(read)
    fireEvent.wheel(read, { deltaY: -100 })
    await later()
    expect(sent()).toEqual([])
    expect(setFrequency).not.toHaveBeenCalled()
  })
})

describe('a step the station refuses', () => {
  it('says why in the station’s words, and the next step starts from the split the radio has', async () => {
    split.mockRejectedValueOnce('Outside your privileges')
    render(panel())
    click(4, 'top')
    await later()
    expect(vi.mocked(pushToast).mock.calls).toEqual([['Outside your privileges', 'error']])
    click(3, 'top') // at once: well inside the time a burst goes on from its own target
    await later()
    expect(sent()).toEqual([14.21532, 14.20632])
  })

  it('with no words of its own: the Split buttons’ sentence', async () => {
    split.mockRejectedValueOnce(new Error('x'))
    render(panel())
    click(3, 'top')
    await later()
    expect(vi.mocked(pushToast).mock.calls).toEqual([['Could not set split', 'error']])
  })
})
