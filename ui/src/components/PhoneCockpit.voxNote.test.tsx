// @vitest-environment jsdom
//
// PTT METHOD VOX KEYS NOTHING, AND THE PTT PRESS SAYS SO (operator decision, 2026-12-11). Under
// VOX Nexus sends the radio no key (`Rig::key` answers Ok and sends nothing), and the PTT used to
// light ON AIR with nothing else said: from the chair, a dead line. A press now toasts the words
// once — on the press, never on its release — and keys exactly as before: `setPtt(true)` still goes
// out, so the engine's path, the ON AIR face and every gate are what they were. With any other
// method (no `pttVox`) nothing is said, and neither does a press whose over is a microphone Nexus
// plays (the Remote's streamed mic, or a computer driving the station), which is what VOX keys on.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import type { AppSnapshot } from '../types'
import { EN } from '../i18n/en'

const { setPtt, setTxEnabled, pushToast, armStreamMic, at } = vi.hoisted(() => ({
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
  pushToast: vi.fn(),
  armStreamMic: vi.fn(async () => true),
  at: { driving: false, streamInput: false },
}))

vi.mock('../api', () => ({
  getSettings: vi.fn(async () => ({})),
  setPtt,
  setTxEnabled,
  armStreamMic,
  releaseStreamMic: vi.fn(async () => {}),
  holdPttLock: vi.fn(async () => ({ ask: false })),
  setRfPower: vi.fn(async () => {}),
  setMicGain: vi.fn(async () => {}),
  setNrLevel: vi.fn(async () => {}),
  setAgc: vi.fn(async () => ({})),
  setScopeSpan: vi.fn(async () => ({})),
  setScopeRef: vi.fn(async () => {}),
  setFlexPanSpan: vi.fn(async () => ({})),
  setFlexPanRef: vi.fn(async () => ({})),
  startQsoRecording: vi.fn(async () => ({})),
  stopQsoRecording: vi.fn(async () => ({})),
  setTune: vi.fn(async () => ({})),
  haltTx: vi.fn(async () => ({})),
  setFrequency: vi.fn(async () => ({})),
  setSplit: vi.fn(async () => ({})),
  setRigFunc: vi.fn(async () => ({})),
  setSidebandOverride: vi.fn(async () => ({})),
  setFilterWidth: vi.fn(async () => ({})),
  openPanelWindow: vi.fn(async () => {}),
}))
vi.mock('../toast', () => ({
  pushToast,
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('../features/durableStore', async (actual) => ({
  ...(await actual<typeof import('../features/durableStore')>()),
  drivesAnotherStation: () => at.driving,
}))
vi.mock('../remote-native/stream-input', async (actual) => ({
  ...(await actual<typeof import('../remote-native/stream-input')>()),
  isStreamInput: () => at.streamInput,
}))

vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div data-testid="vk-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

afterEach(() => {
  cleanup()
  setPtt.mockClear()
  setTxEnabled.mockClear()
  pushToast.mockClear()
  armStreamMic.mockClear()
  at.driving = false
  at.streamInput = false
})

function makeSnap(over: Record<string, unknown> = {}): AppSnapshot {
  return {
    mycall: 'KD9TAW',
    radio: {
      dialMhz: 14.2,
      band: '20m',
      catOk: true,
      sideband: 'USB',
      sidebandOverride: null,
      rigMode: 'USB',
      transmitting: false,
      txEnabled: true,
      txAllowed: true,
      qsoRecording: false,
      rfPower: null,
      micGain: null,
      nrLevel: 0.3,
      agc: 'fast',
      nb: true,
      nr: true,
      notch: null,
      comp: null,
      vox: null,
      filterWidthHz: null,
      splitTxMhz: null,
      smeterDb: null,
      rxLevel: 0,
      phoneSegLo: null,
      phoneSegHi: null,
      ...over,
    },
  } as unknown as AppSnapshot
}

const renderPhone = (over: Record<string, unknown> = {}) =>
  render(<PhoneCockpit snap={makeSnap(over)} theme="dark" onWorkSpot={() => {}} spots={[]} />)

const ptt = () => document.querySelector('.ph-ptt') as HTMLButtonElement

async function press() {
  await act(async () => {
    fireEvent.pointerDown(ptt())
  })
}

const VOX = EN['radio.ptt.voxKeysNothing']
const voxToasts = () => pushToast.mock.calls.filter((c) => c[0] === VOX).length

describe('the Phone PTT under PTT Method VOX', () => {
  it('a held press says VOX keys nothing, once, and still keys as before', async () => {
    renderPhone({ pttVox: true })
    await press()
    expect(pushToast).toHaveBeenCalledWith(VOX, 'info', 5000)
    expect(setPtt, 'the press must go out exactly as before').toHaveBeenCalledWith(true)
    expect(ptt().textContent).toMatch(/ON AIR/i)
    await act(async () => {
      fireEvent.pointerUp(ptt())
    })
    expect(setPtt).toHaveBeenCalledWith(false)
    expect(voxToasts(), 'the release must say nothing').toBe(1)
  })

  it('Space says it once per press, not per key repeat', async () => {
    renderPhone({ pttVox: true })
    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space', key: ' ' })
      fireEvent.keyDown(window, { code: 'Space', key: ' ', repeat: true })
      fireEvent.keyDown(window, { code: 'Space', key: ' ', repeat: true })
    })
    expect(voxToasts()).toBe(1)
    expect(setPtt).toHaveBeenCalledWith(true)
    await act(async () => {
      fireEvent.keyUp(window, { code: 'Space', key: ' ' })
    })
    expect(voxToasts()).toBe(1)
  })

  it('Lock: the click that keys says it, the click that unkeys does not', async () => {
    renderPhone({ pttVox: true })
    await act(async () => {
      fireEvent.click(document.querySelector('.ph-lock input') as HTMLInputElement)
    })
    await press()
    expect(voxToasts()).toBe(1)
    expect(setPtt).toHaveBeenLastCalledWith(true)
    await press()
    expect(setPtt).toHaveBeenLastCalledWith(false)
    expect(voxToasts()).toBe(1)
  })

  it('CONTROL: CAT, RTS or DTR keying (no pttVox) says nothing, and keys the same way', async () => {
    renderPhone({})
    await press()
    expect(setPtt).toHaveBeenCalledWith(true)
    expect(voxToasts()).toBe(0)
  })

  it("the Remote's streamed microphone says nothing: the over is a voice Nexus plays", async () => {
    at.streamInput = true
    renderPhone({ pttVox: true })
    await press()
    expect(armStreamMic, 'the press must arm the streamed mic as before').toHaveBeenCalled()
    expect(voxToasts()).toBe(0)
  })

  it('a computer driving the station says nothing: the station plays its voice', async () => {
    at.driving = true
    renderPhone({ pttVox: true })
    await press()
    expect(setPtt, 'the press must hold the station key as before').toHaveBeenCalledWith(true)
    expect(voxToasts()).toBe(0)
    await act(async () => {
      fireEvent.pointerUp(ptt())
    })
  })
})
