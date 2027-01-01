// @vitest-environment jsdom
//
// A VOICE-KEYER MESSAGE THE ENGINE REFUSES SAYS WHY (the operator, 2026-09-30: "Same drop rule").
//
// `Engine::send_voice` ignored a send made outside the licence's privileges (or with TX off)
// without a word, so an F-key pressed on a frequency the operator may not use did nothing and
// said nothing. It now refuses with the reason, and the keyer's own "Could not play F1" toast
// carries it. The toast module is the real one: what is asserted is the sentence the operator
// reads, not a call to a stub.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { VoiceKeyer, type VoiceKeyerForEnter } from './VoiceKeyer'
import { subscribeToasts, dismissToast, type Toast } from '../toast'

/** The engine's refusal, verbatim (`Engine::send_voice`). */
const REFUSAL = 'TX locked — this frequency is outside your license privileges'

const { playVoiceMessage, startVoiceRecording } = vi.hoisted(() => ({
  playVoiceMessage: vi.fn(async (): Promise<unknown> => ({})),
  startVoiceRecording: vi.fn(async (): Promise<unknown> => ({})),
}))

vi.mock('../api', () => ({
  getVoiceMessages: vi.fn(async () => [{ slot: 1, label: 'CQ', file: '/tmp/cq.wav' }]),
  playVoiceMessage,
  stopVoice: vi.fn(async () => ({})),
  startVoiceRecording,
  stopVoiceRecording: vi.fn(async () => []),
  cancelVoiceRecording: vi.fn(async () => ({})),
  clearVoiceMessage: vi.fn(async () => []),
  importVoiceMessage: vi.fn(async () => []),
}))

let toasts: Toast[] = []
let unsub: () => void = () => {}

beforeEach(() => {
  unsub = subscribeToasts((t) => {
    toasts = t
  })
})
afterEach(() => {
  cleanup()
  for (const t of toasts) dismissToast(t.id)
  unsub()
  playVoiceMessage.mockReset()
  startVoiceRecording.mockReset()
})

/** Render the keyer with TX on, let its slot list load, and press F1's slot. */
async function playF1(lockWords?: string) {
  const { container } = render(<VoiceKeyer txEnabled lockWords={lockWords} keyed={false} voicePlaying={false} />)
  await act(async () => {})
  const slot = container.querySelector<HTMLButtonElement>('.vk-play')
  expect(slot, 'precondition: F1 holds a message').not.toBeNull()
  await act(async () => {
    fireEvent.click(slot!)
  })
  expect(playVoiceMessage).toHaveBeenCalledWith(1)
}

describe('a voice-keyer message the engine refuses', () => {
  it("shows the engine's reason in the keyer's toast", async () => {
    playVoiceMessage.mockRejectedValue(REFUSAL)
    await playF1()
    expect(toasts.map((t) => [t.kind, t.message])).toEqual([
      ['error', `Could not play F1: ${REFUSAL}`],
    ])
  })

  it('says why the license locks transmit, in the words of the lock beside the band', async () => {
    const why = 'TX locked. CW and digital only on this frequency. Phone starts at 7.125.'
    playVoiceMessage.mockRejectedValue(REFUSAL)
    await playF1(why)
    expect(toasts.map((t) => t.message)).toEqual([`Could not play F1: ${why}`])
    // Pressed again, the second takes the place of the first.
    const first = toasts[0].id
    await act(async () => {
      fireEvent.click(document.querySelector('.vk-play')!)
    })
    expect(playVoiceMessage).toHaveBeenCalledTimes(2)
    expect(toasts.map((t) => t.message)).toEqual([`Could not play F1: ${why}`])
    expect(toasts[0].id).not.toBe(first)
  })

  it('answers Enter in the contest strip with the same words, and raises no toast for it', async () => {
    const why = 'TX locked. CW and digital only on this frequency. Phone starts at 7.125.'
    playVoiceMessage.mockRejectedValue(REFUSAL)
    let keyer: VoiceKeyerForEnter | null = null
    const esm = { lit: [], report: (k: VoiceKeyerForEnter | null) => void (keyer = k ?? keyer), onStop: () => {}, onPlay: () => {} }
    render(<VoiceKeyer txEnabled lockWords={why} esm={esm} keyed={false} voicePlaying={false} />)
    await act(async () => {})
    let said: string | null = null
    await act(async () => {
      said = await keyer!.play(1)
    })
    expect(said).toBe(why)
    expect(toasts).toEqual([])
  })

  it('raises nothing when the engine takes the message', async () => {
    playVoiceMessage.mockResolvedValue({})
    await playF1()
    expect(toasts).toEqual([])
  })
})

/** A refused recording, as the screen words it: a computer driving a station, its PTT held. */
const RECORD_REFUSAL = 'The PTT is held on this computer. Let go of PTT, then record.'

describe('a recording that is refused', () => {
  it("shows the reason in the keyer's toast, and records nothing", async () => {
    startVoiceRecording.mockRejectedValue(RECORD_REFUSAL)
    const { container } = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
    await act(async () => {})
    const record = container.querySelector<HTMLButtonElement>('.vk-tool')
    expect(record?.textContent, 'precondition: the slot offers Record').toBe('●')
    await act(async () => {
      fireEvent.click(record!)
    })
    expect(startVoiceRecording).toHaveBeenCalled()
    expect(toasts.map((t) => [t.kind, t.message])).toEqual([
      ['error', `Could not start recording: ${RECORD_REFUSAL}`],
    ])
    expect(container.querySelector('.vk-slot.rec'), 'nothing reads as recording').toBeNull()
  })
})
