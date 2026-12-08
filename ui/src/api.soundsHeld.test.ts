// @vitest-environment jsdom
// No Nexus beep while anything is keyed, and none on an output that may be a TX audio device: the
// window learns both where it learns the station, its snapshot poll (`subscribeSnapshot`), so every
// window that shows the station holds its beeps the same way. On the air is `isOnAir` (types.ts),
// the one answer the ON AIR sign uses: the FT slot flag, any other owner of the transmitter (voice,
// CW, tune, RTTY, PSK, SSTV, a held mic key) and the rig's own PTT read back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeSnapshot } from './api'
import { beep, setSoundsOnAir, setSoundsOutputRefused } from './alerts'

let notes = 0
class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    notes++
    return { type: 'sine', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }
  }
  createGain() {
    return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }
  }
}

/** What the station answers: the radio as given, and the output check as given. */
let radio: Record<string, unknown> = {}
let output: () => Promise<unknown> = () => Promise.resolve(null)
const bridge = vi.fn((cmd: string) => {
  if (cmd === 'get_snapshot') return Promise.resolve({ radio })
  if (cmd === 'ui_sounds_refused') return output()
  return Promise.reject(new Error(`unexpected ${cmd}`))
})
const flush = () => vi.advanceTimersByTimeAsync(0)
/** Whether a beep is heard now. */
const heard = () => {
  notes = 0
  beep(990)
  return notes > 0
}
const RX = { transmitting: false, txBusyReason: null, rigKeyed: false }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
  ;(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: bridge }
  radio = { ...RX }
  output = () => Promise.resolve(null)
  bridge.mockClear()
})
afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  setSoundsOnAir(false)
  setSoundsOutputRefused(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the snapshot poll holds the beeps while anything is keyed', () => {
  const keyed: Array<[string, Record<string, unknown>]> = [
    ['an FT over', { ...RX, transmitting: true }],
    ['a voice, CW, tune, RTTY, PSK or SSTV over', { ...RX, txBusyReason: 'voice' }],
    ['the rig keyed by its own PTT', { ...RX, rigKeyed: true }],
  ]
  for (const [what, keyedRadio] of keyed) {
    it(`${what}: silent while keyed, heard once unkeyed`, async () => {
      const stop = subscribeSnapshot(() => {})
      await vi.advanceTimersByTimeAsync(300)
      expect(heard(), 'control: receiving, a beep is heard').toBe(true)
      radio = keyedRadio
      await vi.advanceTimersByTimeAsync(300)
      expect(heard()).toBe(false)
      radio = { ...RX }
      await vi.advanceTimersByTimeAsync(300)
      expect(heard()).toBe(true)
      stop()
    })
  }
})

describe("the snapshot poll holds the beeps while this computer's default output may be a TX device", () => {
  it('a refusal silences them, and a clear answer lets them play', async () => {
    output = () => Promise.resolve('txDefault')
    const stop = subscribeSnapshot(() => {})
    await flush()
    expect(heard()).toBe(false)
    output = () => Promise.resolve(null)
    await vi.advanceTimersByTimeAsync(5000)
    expect(heard()).toBe(true)
    stop()
  })

  it('silent until the first answer, and silent when the check cannot be made', async () => {
    let answer: (v: unknown) => void = () => {}
    output = () => new Promise((resolve) => (answer = resolve))
    const stop = subscribeSnapshot(() => {})
    expect(heard(), 'before the first answer').toBe(false)
    answer(null)
    await flush()
    expect(heard(), 'control: answered clear').toBe(true)
    output = () => Promise.reject(new Error('no such command'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(heard(), 'the check failed').toBe(false)
    stop()
  })

  it('outside the desktop shell there is no TX device to guard and no check is asked', async () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    ;(window as unknown as { __NEXUS_TV_RPC__?: string }).__NEXUS_TV_RPC__ = '/connect/rpc'
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ radio: RX })))))
    const stop = subscribeSnapshot(() => {})
    await vi.advanceTimersByTimeAsync(300)
    expect(heard()).toBe(true)
    expect(bridge).not.toHaveBeenCalled()
    stop()
    delete (window as unknown as { __NEXUS_TV_RPC__?: string }).__NEXUS_TV_RPC__
  })
})
