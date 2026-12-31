// @vitest-environment jsdom
//
// TX OFF, OR A STOP, UNDER A HELD PTT ENDS THE PRESS, AND THE BUTTON SAYS SO (2026-12-24). The engine
// drops the press (`radio.pttDropped` until PTT is let go), so a button still drawn ON AIR once TX is
// back on names a transmission there is not. Held by hand it asks to be let go; in Lock nobody's hand
// is on it, so the cockpit lets go itself. TX On never presses PTT.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { StreamInputDispatcher } from '../remote-native/stream-input'
import type { AppSnapshot } from '../types'

const { setPtt, armMic, releaseMic } = vi.hoisted(() => ({
  setPtt: vi.fn(async (_on: boolean) => ({})),
  armMic: vi.fn(async () => true),
  releaseMic: vi.fn(async () => {}),
}))
vi.mock('../api', async (real) => ({
  ...(await real<object>()), setPtt, setTxEnabled: vi.fn(async () => ({})), haltTx: vi.fn(async () => ({})),
  armStreamMic: armMic, releaseStreamMic: releaseMic,
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (f: () => Promise<unknown>) => f()) }))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <input aria-label="log" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

const cockpit = (over = {}) => {
  const radio = { dialMhz: 14.25, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, rxLevel: 0, ...over }
  return <PhoneCockpit snap={{ mycall: 'KD9TAW', radio } as unknown as AppSnapshot} theme="dark" onWorkSpot={() => {}} spots={[]} />
}
const ptt = () => document.querySelector<HTMLButtonElement>('.ph-ptt')!
const lockBox = () => document.querySelector<HTMLInputElement>('.ph-lock input')!
const sent = () => setPtt.mock.calls.map(([on]) => on)
const drawnPressed = () => ptt().classList.contains('keyed') || ptt().getAttribute('aria-pressed') === 'true'
const space = (type: 'keyDown' | 'keyUp') => fireEvent[type](window, { key: ' ', code: 'Space' })

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const held = [
  ['the button', () => fireEvent.pointerDown(ptt()), () => fireEvent.pointerUp(ptt())],
  ['Space', () => space('keyDown'), () => space('keyUp')],
] as const

// TX Off seen, and TX Off and on (or Stop TX and TX On) between two snapshots.
for (const seen of [true, false])
  for (const [how, press, letGo] of held)
    it(`${how} held, TX off and on, ${seen ? 'each seen' : 'between two snapshots'}: not drawn pressed, asks to let go, keys nothing`, () => {
      const { rerender } = render(cockpit())
      press()
      expect(drawnPressed(), 'premise: on the air').toBe(true)
      if (seen) {
        rerender(cockpit({ txEnabled: false, pttDropped: true }))
        expect(drawnPressed(), 'TX is off').toBe(false)
        expect(ptt().textContent).toMatch(/TX OFF/)
      }
      rerender(cockpit({ pttDropped: true }))
      expect(drawnPressed(), 'TX On lit it again').toBe(false)
      expect(ptt().textContent).toBe('Over ended — release PTT')
      expect(sent(), 'TX On pressed PTT').toEqual([true])
      letGo()
      expect(sent()).toEqual([true, false])
      rerender(cockpit())
      expect(ptt().textContent).toBe('PUSH TO TALK')
      press()
      expect(sent(), 'a new press keys').toEqual([true, false, true])
      expect(ptt().textContent).toBe('ON AIR — release to stop')
    })

for (const seen of [true, false])
  it(`Lock, TX off and on, ${seen ? 'each seen' : 'between two snapshots'}: let go by itself, and the next click keys`, () => {
    const { rerender } = render(cockpit())
    fireEvent.click(lockBox())
    setPtt.mockClear() // ticking Lock lets go of whatever was held
    const click = () => {
      fireEvent.pointerDown(ptt())
      fireEvent.pointerUp(ptt())
    }
    click()
    expect(sent()).toEqual([true])
    if (seen) rerender(cockpit({ txEnabled: false, pttDropped: true }))
    else rerender(cockpit({ pttDropped: true }))
    expect(sent(), 'nobody holds it, so the cockpit lets go').toEqual([true, false])
    rerender(cockpit())
    expect(drawnPressed()).toBe(false)
    expect(ptt().textContent).toBe('PUSH TO TALK')
    click()
    expect(sent(), 'one click, one key').toEqual([true, false, true])
    expect(drawnPressed()).toBe(true)
  })

it('a press through the stream that TX off ended is not drawn pressed when TX comes back', async () => {
  const { rerender } = render(cockpit())
  const stream = new StreamInputDispatcher(window as Window & typeof globalThis)
  await act(async () => stream.handle({ type: 'key', action: 'down', code: 'Space', key: ' ', modifiers: 0, repeat: false }))
  expect(armMic).toHaveBeenCalledTimes(1)
  rerender(cockpit({ txEnabled: false }))
  rerender(cockpit())
  expect(drawnPressed(), 'TX On lit it again').toBe(false)
  expect(ptt().textContent).toBe('Over ended — release PTT')
  stream.dispose()
})
