// @vitest-environment jsdom
//
// A spin of the wheel over the dial while the operator selects the other receiver at the radio (#698): the target
// the wheel had built up is a frequency of the receiver before, and never goes to the one now on screen.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { CockpitDial } from './CockpitHeader'
import type { AppSnapshot } from '../types'
import { setFrequency } from '../api'

vi.mock('../api', () => ({ setFrequency: vi.fn(() => Promise.resolve(null)) }))

const MAIN = 14.25
const SUB = 438.5
type Radio = AppSnapshot['radio']
const radio = (dialMhz: number, over: Partial<Radio>) =>
  ({ dialMhz, catOk: true, sideband: 'USB', txAllowed: true, ...over }) as unknown as Radio
const dial = (r: Radio) => <CockpitDial radio={r} wheelTune wheelStepHz={100} />
const sent = () => vi.mocked(setFrequency).mock.calls.map(([mhz]) => Math.round(mhz * 1e6))
const FLUSH = 130

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.mocked(setFrequency).mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function spinning(r: Radio) {
  const v = render(dial(r))
  const el = v.container.querySelector('.ch-readout')!
  return { show: (next: Radio) => v.rerender(dial(next)), notch: () => fireEvent.wheel(el, { deltaY: -100 }) }
}

describe('a spin of the wheel under way when the receiver changes', () => {
  it.each([
    ['Sub', MAIN, 'main', SUB, 'sub'],
    ['Main', SUB, 'sub', MAIN, 'main'],
  ] as const)('goes on from the dial of %s, now on screen', (_, from, was, to, now) => {
    const w = spinning(radio(from, { receiver: was }))
    w.notch()
    vi.advanceTimersByTime(FLUSH)
    w.show(radio(to, { receiver: now, receiverMovedTick: 1 }))
    w.notch()
    vi.advanceTimersByTime(FLUSH)
    expect(sent()).toEqual([Math.round(from * 1e6) + 100, Math.round(to * 1e6) + 100])
  })

  it('sends nothing of a notch made before the change', () => {
    const w = spinning(radio(MAIN, { receiver: 'main' }))
    w.notch()
    w.show(radio(SUB, { receiver: 'sub' }))
    vi.advanceTimersByTime(FLUSH)
    expect(sent()).toEqual([])
  })

  it('starts again too when the radio did not say which receiver it is on', () => {
    const w = spinning(radio(MAIN, { receiver: 'main' }))
    w.notch()
    vi.advanceTimersByTime(FLUSH)
    w.show(radio(MAIN, { receiver: 'main', receiverUnsaidTick: 1 }))
    w.notch()
    vi.advanceTimersByTime(FLUSH)
    expect(sent()).toEqual([14_250_100, 14_250_100])
  })

  it('is never broken by the receiver being unknown for a moment, nor on a radio that names none', () => {
    for (const [first, second] of [['main', undefined], [undefined, undefined], [undefined, 'main']] as const) {
      vi.mocked(setFrequency).mockClear()
      const w = spinning(radio(MAIN, { receiver: first }))
      w.notch()
      vi.advanceTimersByTime(FLUSH)
      w.show(radio(MAIN, { receiver: second }))
      w.notch()
      vi.advanceTimersByTime(FLUSH)
      expect(sent()).toEqual([14_250_100, 14_250_200])
      cleanup()
    }
  })
})

it('every wheel in the app is told whose dial it turns', () => {
  const src = join(__dirname, '..')
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
  let calls = 0
  let maps = 0
  for (const f of files) {
    const text = readFileSync(join(src, f), 'utf8')
    for (const m of text.matchAll(/^.*\buseWheelTune\(\w+, \{[\s\S]*?\n? *\}\)/gm)) {
      calls += 1
      expect(m[0], f).toMatch(/\bdialOf\b/)
    }
    // The map and the strip are handed it along with the leave to tune.
    for (const m of text.matchAll(/<Band(?:Map|Strip)\n[\s\S]*?\n\s+\/>/g)) {
      if (!/\btuneEnabled=/.test(m[0])) continue
      maps += 1
      expect(m[0], f).toMatch(/\bdialOf=/)
    }
  }
  expect([calls, maps]).toEqual([7, 3])
})
