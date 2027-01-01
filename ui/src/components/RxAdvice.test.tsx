// @vitest-environment jsdom
//
// The sentence under the receive level: what it says for each verdict, when it asks for one and when it does
// not, and where its two buttons go.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', () => ({ getRxLevelAdvice: vi.fn(), openSoundSettings: vi.fn(), getMeters: vi.fn() }))
vi.mock('../toast', () => ({ pushToast: vi.fn() }))
import { getRxLevelAdvice, openSoundSettings } from '../api'
import { setRemoteStation } from '../features/durableStore'
import { pushToast } from '../toast'
import type { RxLevelAdvice } from '../types'
import { LiveMetersActive } from './LiveMeters'
import { RxAdvice } from './RxAdvice'

const ask = vi.mocked(getRxLevelAdvice)
const CODEC = 'Microphone (USB Audio CODEC)'
const IDLE = { transmitting: false, txBusyReason: null, rigKeyed: false, rigMode: 'PKTUSB' }

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const says = () => screen.queryByRole('status')?.textContent ?? null
const answer = (state: RxLevelAdvice['state'], byGain = false) => ask.mockResolvedValue({ state, byGain })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  ask.mockReset()
  vi.mocked(openSoundSettings).mockReset().mockResolvedValue()
  vi.mocked(pushToast).mockReset()
  answer('good')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setRemoteStation(false)
  delete (document as { visibilityState?: unknown }).visibilityState
})

describe('what it says', () => {
  const cases: [RxLevelAdvice['state'], boolean, string, string][] = [
    ['checking', false, 'Listening…', 'Listening…'],
    [
      'nothing', false,
      'No sound arrives. Check the cable, the radio and the input picked above.',
      'No sound arrives. Check the cable, the radio and the input picked above.',
    ],
    [
      'quiet', false,
      'Too quiet. Turn up ACC/USB AF Output Level (SET > Connectors) on your IC-7300.',
      'Too quiet. Turn up the receive level on your radio or interface.',
    ],
    [
      'good', false,
      'Good level. A quiet band is not a fault.',
      'Good level. A quiet band is not a fault.',
    ],
    [
      'loud', false,
      'Too loud. Turn down ACC/USB AF Output Level (SET > Connectors) on your IC-7300.',
      'Too loud. Turn down the receive level on your radio or interface.',
    ],
    ['loud', true, 'Too loud. Turn down RX Gain in Nexus.', 'Too loud. Turn down RX Gain in Nexus.'],
    [
      'clipping', false,
      'Clipping. Turn down ACC/USB AF Output Level (SET > Connectors) on your IC-7300.',
      'Clipping. Turn down the receive level on your radio or interface.',
    ],
    [
      'clipping', true,
      'Clipping. Turn down RX Gain in Nexus.',
      'Clipping. Turn down RX Gain in Nexus.',
    ],
  ]
  it.each(cases)('%s (by gain: %s)', async (state, byGain, named, general) => {
    answer(state, byGain)
    const { rerender } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(300)
    expect(says()).toBe(named)
    rerender(<RxAdvice radio={IDLE} model={3070} card={CODEC} />)
    expect(says()).toBe(general)
  })

  it('on FM, little or no sound may be a closed squelch', async () => {
    // PKTFM: APRS and SSTV on a radio's FM data mode.
    for (const rigMode of ['FM', 'PKTFM']) {
      for (const state of ['nothing', 'quiet'] as const) {
        answer(state)
        render(<RxAdvice radio={{ ...IDLE, rigMode }} model={3073} card={CODEC} />)
        await advance(300)
        expect(says()).toBe('Little or no sound arrives. On FM a closed squelch does that too: open it, then look again.')
        cleanup()
      }
    }
  })

  it('says what to do first where the input picked is not the one heard, and judges nothing', async () => {
    render(<RxAdvice radio={IDLE} model={3073} card="" instead="Pick a card first." />)
    await advance(2000)
    expect(says()).toBe('Pick a card first.')
    expect(ask).not.toHaveBeenCalled()
  })

  it('is not there where the station does not answer', async () => {
    ask.mockRejectedValue(new Error('no such command'))
    render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(300)
    expect(says()).toBeNull()
  })
})

describe('when it asks', () => {
  it('only while it is on screen', async () => {
    const { unmount } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(1000)
    expect(ask.mock.calls.length).toBe(5)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await advance(1000)
    expect(ask.mock.calls.length, 'the window is hidden').toBe(5)
    unmount()
    delete (document as { visibilityState?: unknown }).visibilityState
    await advance(1000)
    expect(ask.mock.calls.length, 'the page is closed').toBe(5)
    render(
      <LiveMetersActive.Provider value={false}>
        <RxAdvice radio={IDLE} model={3073} card={CODEC} />
      </LiveMetersActive.Provider>,
    )
    await advance(1000)
    expect(ask.mock.calls.length, 'its screen is kept but not shown').toBe(5)
  })

  it.each([{ transmitting: true }, { txBusyReason: 'Tuning' }, { rigKeyed: true }])(
    'not during an over (%o), and anew after it',
    async (keyed) => {
      answer('loud')
      const { rerender } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
      await advance(300)
      rerender(<RxAdvice radio={{ ...IDLE, ...keyed }} model={3073} card={CODEC} />)
      expect(says()).toBe('Not checked while transmitting.')
      ask.mockClear()
      await advance(5000)
      expect(ask).not.toHaveBeenCalled()
      answer('checking')
      rerender(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
      expect(says(), 'the verdict from before the over is gone').toBe('Listening…')
      await advance(600)
      expect(ask.mock.calls.length).toBe(3)
    },
  )

  // The station forgets what it heard once it is not asked for a second and a half (`ADVICE_TTL`), so after
  // an over shorter than that the line waits it out: the over's own sound is never judged.
  it('after a short over, only once the station has forgotten it', async () => {
    answer('loud')
    const { rerender } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(0)
    rerender(<RxAdvice radio={{ ...IDLE, transmitting: true }} model={3073} card={CODEC} />)
    await advance(400)
    ask.mockClear()
    rerender(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(1500)
    expect(ask, '1.9 s after the last question').not.toHaveBeenCalled()
    expect(says()).toBe('Listening…')
    await advance(400)
    expect(ask).toHaveBeenCalled()
  })
})

describe('what does not keep it waiting', () => {
  it('a mount React makes twice, as in development', async () => {
    render(<StrictMode><RxAdvice radio={IDLE} model={3073} card={CODEC} /></StrictMode>)
    await advance(300)
    expect(says()).toBe('Good level. A quiet band is not a fault.')
  })

  it('another input picked and put back', async () => {
    const { rerender } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(300)
    rerender(<RxAdvice radio={IDLE} model={3073} card={CODEC} instead="Press Apply." />)
    await advance(300)
    rerender(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    await advance(300)
    expect(says()).toBe('Good level. A quiet band is not a fault.')
  })
})

describe('its buttons', () => {
  it("open the computer's sound settings, and say so when they do not open", async () => {
    render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sound settings' }))
    await advance(0)
    expect(openSoundSettings).toHaveBeenCalledTimes(1)
    expect(pushToast).not.toHaveBeenCalled()
    vi.mocked(openSoundSettings).mockRejectedValue('no launcher')
    fireEvent.click(screen.getByRole('button', { name: 'Sound settings' }))
    await advance(0)
    expect(pushToast).toHaveBeenCalledWith("Could not open this computer's sound settings", 'error')
  })

  it('go to RX Gain where the page has a way to it', () => {
    const onRxGain = vi.fn()
    const { rerender } = render(<RxAdvice radio={IDLE} model={3073} card={CODEC} onRxGain={onRxGain} />)
    fireEvent.click(screen.getByRole('button', { name: 'RX Gain' }))
    expect(onRxGain).toHaveBeenCalledTimes(1)
    rerender(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    expect(screen.queryByRole('button', { name: 'RX Gain' })).toBeNull()
  })

  it("do not offer the station's sound settings on a computer that drives it from elsewhere", () => {
    setRemoteStation(true)
    render(<RxAdvice radio={IDLE} model={3073} card={CODEC} />)
    expect(screen.queryByRole('button', { name: 'Sound settings' })).toBeNull()
  })
})
