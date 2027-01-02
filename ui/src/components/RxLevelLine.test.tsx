// @vitest-environment jsdom
//
// The one line about the receive level while operating: when it comes, when it goes, when it says nothing, its one
// button and its ✕. Where it is mounted, and that it is not elsewhere, is App.rxLevelLine.test.tsx's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', () => ({ getRxLevelAdvice: vi.fn(), openSoundSettings: vi.fn(), getMeters: vi.fn() }))
import { getRxLevelAdvice } from '../api'
import { heardCard, RX_LEVEL_LINE_KEY, RX_LEVEL_VIEWS, setRxLevelLine } from '../features/rxLevelLine'
import { dismissToast, subscribeToasts, type Toast } from '../toast'
import type { RxLevelAdvice } from '../types'
import { askAgainForTest, GOOD_WHILE_S, RxLevelLine } from './RxLevelLine'
import { Toasts } from './Toasts'

const ask = vi.mocked(getRxLevelAdvice)
const CODEC = 'Microphone (USB Audio CODEC)'
const IDLE = { transmitting: false, txBusyReason: null, rigKeyed: false, rigMode: 'PKTUSB', sideband: 'USB', catOk: true as boolean | null, audioError: null as string | null }
const SETTINGS = { audioIn: CODEC, rigModel: 3073, rigConn: 'serial', flexNativeAudio: false }
const OVER = { ...IDLE, transmitting: true }

let toasts: Toast[] = []
let stop = () => {}
const onOpen = vi.fn()
const line = (radio: Record<string, unknown> = IDLE, settings: Record<string, unknown> = SETTINGS) => (
  <>
    <RxLevelLine radio={radio as never} setUp={settings as never} onOpen={onOpen} />
    <Toasts />
  </>
)
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** Half a second at a time: React draws what an answer changed only as each step ends. */
const seconds = async (s: number) => {
  for (let i = 0; i < s * 2; i++) await advance(500)
}
const answer = (state: RxLevelAdvice['state'], byGain = false) => ask.mockImplementation(async () => ({ state, byGain }))
const says = () => toasts.map((x) => x.message)
const LOUD = 'Too loud. Turn down ACC/USB AF Output Level (SET > Connectors) on your IC-7300.'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] })
  localStorage.clear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  ask.mockReset()
  onOpen.mockReset()
  askAgainForTest()
  answer('loud')
  stop = subscribeToasts((now) => {
    toasts = now
  })
})
afterEach(() => {
  cleanup()
  for (const x of toasts) dismissToast(x.id)
  stop()
  vi.useRealTimers()
  delete (document as { visibilityState?: unknown }).visibilityState
})

describe('when it comes', () => {
  it.each([
    ['loud', false, LOUD],
    ['loud', true, 'Too loud. Turn down RX Gain in Nexus.'],
    ['clipping', false, 'Clipping. Turn down ACC/USB AF Output Level (SET > Connectors) on your IC-7300.'],
    ['quiet', false, 'Too quiet. Turn up ACC/USB AF Output Level (SET > Connectors) on your IC-7300.'],
    ['nothing', false, 'No sound arrives. Check the cable, the radio and the input device.'],
  ] as const)('%s (by gain: %s) for a minute, and not before', async (state, byGain, words) => {
    answer(state, byGain)
    render(line())
    await seconds(GOOD_WHILE_S - 2)
    expect(says(), 'two seconds short of it').toEqual([])
    await seconds(4)
    expect(says()).toEqual([words])
    await seconds(600)
    expect(says(), 'one line, however long it lasts').toEqual([words])
  })

  it('a good level never brings it', async () => {
    answer('good')
    render(line())
    await seconds(1800)
    expect(says()).toEqual([])
  })

  it('a good reading in between starts the minute again', async () => {
    render(line())
    for (let i = 0; i < 10; i++) {
      answer('loud')
      await seconds(40)
      expect(says()).toEqual([])
      answer('good')
      await seconds(3)
    }
  })

  it('too loud and too quiet are not added up', async () => {
    render(line())
    await seconds(40)
    answer('quiet')
    await seconds(40)
    expect(says()).toEqual([])
    await seconds(25)
    expect(says()[0]).toMatch(/^Too quiet/)
  })

  it('FT8, an over every other period: the time between the overs adds up, the overs do not', async () => {
    const { rerender } = render(line())
    // 15 s of receiving, of which the station needs two to forget the over before.
    let heard = 0
    for (let i = 0; i < 4; i++) {
      await seconds(15)
      heard += 15
      expect(says(), `${heard} s heard`).toEqual([])
      rerender(line(OVER))
      await seconds(15)
      expect(says(), 'in the over').toEqual([])
      rerender(line())
    }
    // The minute is full in the middle of this period: the line waits for the start of the next one.
    await seconds(14)
    expect(says()).toEqual([])
    rerender(line(OVER))
    await seconds(15)
    rerender(line())
    await seconds(3)
    expect(says()).toEqual([LOUD])
  })

  // Seconds a period lasts; of receiving between two overs, the station needs two to forget the over before.
  it.each([
    ['FT8, calling CQ', 15, [1], 12],
    ['FT4, calling CQ', 7.5, [1], 5],
    ['FT8, now and then an own period left out', 15, [1, 1, 3], 12],
    ['FT4, now and then an own period left out', 7.5, [1, 1, 3], 5],
    ['FT4, every other own period left out', 7.5, [3], 5],
  ] as const)('%s: it always stands long enough to read and close', async (_, period, receiving, least) => {
    const { rerender } = render(line())
    const stood: number[] = []
    for (let over = 0; over < 40; over++) {
      let up = 0
      for (let i = 0; i < period * 2 * receiving[over % receiving.length]; i++) {
        await advance(500)
        if (says().length) up += 0.5
      }
      if (up) stood.push(up)
      rerender(line(OVER))
      await seconds(period)
      expect(says(), 'in the over').toEqual([])
      rerender(line())
    }
    expect(stood.length).toBeGreaterThan(1)
    expect(Math.min(...stood), `seconds it stood: ${stood.join(' ')}`).toBeGreaterThanOrEqual(least)
  })

  it('an over that begins in the very moment the minute is full leaves nothing to flash up after it', async () => {
    const { rerender } = render(line())
    // The over in every half second about that moment, drawn together with what the clock did.
    for (let half = 0; half < 12; half++) {
      answer('good')
      await seconds(4)
      answer('loud')
      await seconds(GOOD_WHILE_S - 3 + half / 2)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500)
        rerender(line(OVER))
      })
      expect(says()).toEqual([])
      let flashed = 0
      const off = subscribeToasts((now) => {
        flashed += now.length
      })
      rerender(line())
      await seconds(1)
      off()
      expect(flashed, `the over ${half / 2} s on`).toBe(0)
    }
  })

  it('a window nobody sees judges nothing', async () => {
    render(line())
    await seconds(10)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await seconds(600)
    expect(says()).toEqual([])
  })
})

describe('when it goes', () => {
  const shown = async () => {
    const r = render(line())
    await seconds(GOOD_WHILE_S + 2)
    expect(says()).toEqual([LOUD])
    return r
  }

  it.each([{ transmitting: true }, { txBusyReason: 'Tuning' }, { rigKeyed: true }])(
    'at once when an over begins (%o), and it is not back before another minute of receiving',
    async (keyed) => {
      const { rerender } = await shown()
      rerender(line({ ...IDLE, ...keyed }))
      await advance(0)
      expect(says()).toEqual([])
      await seconds(300)
      expect(says(), 'through a long over').toEqual([])
      rerender(line())
      await seconds(GOOD_WHILE_S - 2)
      expect(says()).toEqual([])
      await seconds(5)
      expect(says()).toEqual([LOUD])
    },
  )

  it('by itself once the level is good', async () => {
    await shown()
    answer('good')
    await seconds(1)
    expect(says()).toEqual([])
  })

  it('when its screen is left', async () => {
    const { rerender } = await shown()
    rerender(<Toasts />)
    await advance(0)
    expect(says()).toEqual([])
  })

  it('when it is switched off, and switched off it asks the station for nothing', async () => {
    await shown()
    act(() => setRxLevelLine(false))
    await advance(0)
    expect(says()).toEqual([])
    expect(localStorage.getItem(RX_LEVEL_LINE_KEY)).toBe('off')
    ask.mockClear()
    await seconds(600)
    expect(says()).toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it('with its ✕ for the rest of the session, on every screen', async () => {
    const { unmount, rerender } = await shown()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }))
    await seconds(300)
    expect(says()).toEqual([])
    rerender(line(OVER))
    await seconds(15)
    rerender(line())
    await seconds(300)
    expect(says(), 'an over does not bring it back').toEqual([])
    unmount()
    ask.mockClear()
    render(line())
    await seconds(600)
    expect(says()).toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it('with its one button, which opens the place to set it', async () => {
    await shown()
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Open Settings →', '×'])
    fireEvent.click(buttons[0])
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(says()).toEqual([])
  })
})

describe('what it does not speak of', () => {
  const never = async (state: RxLevelAdvice['state'], radio: Record<string, unknown>, settings?: Record<string, unknown>) => {
    answer(state)
    render(line({ ...IDLE, ...radio }, { ...SETTINGS, ...settings }))
    await seconds(600)
    expect(says()).toEqual([])
  }

  it.each(['FM', 'PKTFM'])('a closed squelch on %s', async (rigMode) => {
    await never('nothing', { rigMode })
    cleanup()
    await never('quiet', { rigMode })
  })
  it('a closed squelch where the radio does not say its mode', () => never('nothing', { rigMode: null, sideband: 'FM' }))
  it('…but FM that is too loud it does', async () => {
    render(line({ ...IDLE, rigMode: 'PKTFM' }))
    await seconds(GOOD_WHILE_S + 2)
    expect(says()).toEqual([LOUD])
  })
  // The noise falls with the width, by 7 dB at 500 Hz: a level that is right for FT8 then reads too quiet.
  it.each([
    { rigMode: 'CW', filterWidthHz: 500 },
    { rigMode: 'CWR' },
    { rigMode: null, sideband: 'CW' },
    { rigMode: 'PKTUSB', operatingMode: 'cw', filterWidthHz: 2400 },
    { rigMode: 'PKTLSB', filterWidthHz: 250 },
    { rigMode: 'RTTY', filterWidthHz: 500 },
    { rigMode: 'PKTUSB', filterWidthHz: 1400 },
  ])('"too quiet" in CW or through a narrow filter (%o)', (radio) => never('quiet', radio))
  it.each([1800, 3000, null])('…but through a filter for the whole passband it does (%s Hz)', async (filterWidthHz) => {
    answer('quiet')
    render(line({ ...IDLE, filterWidthHz }))
    await seconds(GOOD_WHILE_S + 2)
    expect(says()[0]).toMatch(/^Too quiet/)
  })
  it.each(['loud', 'clipping', 'nothing'] as const)('…and in CW it still says %s', async (state) => {
    answer(state)
    render(line({ ...IDLE, rigMode: 'CW', operatingMode: 'cw', filterWidthHz: 500 }))
    await seconds(GOOD_WHILE_S + 2)
    expect(says()).toHaveLength(1)
  })
  it('a radio that is off', () => never('nothing', { catOk: false }))
  it('a sound card that did not open, which has its own notice', () => never('nothing', { audioError: 'Could not open' }))
  it('no sound card picked', () => never('quiet', {}, { audioIn: '' }))
  it('the audio of a TCI program', () => never('quiet', {}, { rigConn: 'tci' }))
  it("a Flex's own audio", () => never('quiet', {}, { rigModel: 23005, flexNativeCat: true, flexRadioIp: '10.0.0.5', flexNativeAudio: true }))
  it('a station that does not answer', async () => {
    ask.mockRejectedValue(new Error('no such command'))
    render(line())
    await seconds(600)
    expect(says()).toEqual([])
  })
})

it('is for the screens that decode, and Phone is not one', () => {
  expect([...RX_LEVEL_VIEWS].sort()).toEqual(['aprs', 'chat', 'cw', 'js8', 'jtty', 'operate', 'psk', 'rtty', 'sstv'])
})

it('hears the sound card where a TCI or Flex connection leaves the audio to it', () => {
  const at = (over: Record<string, unknown>) => heardCard({ ...SETTINGS, ...over } as never)
  expect(at({})).toBe(CODEC)
  expect(at({ rigConn: 'tci', tciAudio: false })).toBe(CODEC)
  expect(at({ rigConn: 'tci', rigModel: 0 })).toBe(CODEC)
  expect(at({ rigModel: 23005, flexNativeCat: true, flexRadioIp: '10.0.0.5' })).toBe(CODEC)
})
