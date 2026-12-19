// @vitest-environment jsdom
//
// A TAKE IN PROGRESS IS NEVER THROWN AWAY BY A PRESS ON THE KEYS, AND AN IMPORT NEVER FAILS IN SILENCE.
// Starting a recording empties the recorder, and a press on the slot that was recording started it again: the take was
// gone, nothing was saved and nothing was said. That press now stops and saves, as ■ Stop & save does. A double-click is
// one press, whatever it lands on: its second click neither ends the take the first one started nor plays the message
// the first one saved. An import whose file the window could not read said nothing at all; it now says so, as every
// other import failure does.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
import { VoiceKeyer } from './VoiceKeyer'
import { subscribeToasts, dismissToast, type Toast } from '../toast'
import { pendingVoiceDeletes } from '../features/voiceDelete'
import type { VoiceMessage } from '../types'

const api = vi.hoisted(() => {
  const SLOTS: VoiceMessage[] = [
    { slot: 1, label: 'CQ', file: '/voice/slot1.wav' },
    { slot: 2, label: 'My Call', file: '' },
    { slot: 3, label: 'Report', file: '' },
  ]
  return {
    getVoiceMessages: vi.fn(async () => SLOTS.map((m) => ({ ...m }))),
    clearVoiceMessage: vi.fn(async () => SLOTS.map((m) => ({ ...m }))),
    playVoiceMessage: vi.fn(async (_slot: number): Promise<unknown> => ({})),
    stopVoice: vi.fn(async () => ({})),
    startVoiceRecording: vi.fn(async () => ({})),
    stopVoiceRecording: vi.fn(async (slot: number, _label: string) =>
      SLOTS.map((m) => (m.slot === slot ? { ...m, file: `/voice/slot${slot}.wav` } : { ...m })),
    ),
    cancelVoiceRecording: vi.fn(async () => ({})),
    importVoiceMessage: vi.fn(async (_slot: number, _label: string, _bytes: number[]) =>
      SLOTS.map((m) => ({ ...m })),
    ),
  }
})
vi.mock('../api', () => api)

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
  for (const fn of Object.values(api)) fn.mockClear()
})

const onPlay = vi.fn()
async function renderKeyer() {
  onPlay.mockClear()
  render(
    <VoiceKeyer
      txEnabled
      keyed={false}
      voicePlaying={false}
      esm={{ lit: [], report: () => {}, onStop: () => {}, onPlay }}
    />,
  )
  await act(async () => {})
}

const slotOf = (n: number) =>
  [...document.querySelectorAll<HTMLElement>('.vk-slot')].find(
    (s) => s.querySelector('.vk-fkey')?.textContent === `F${n}`,
  )!
const playOf = (n: number) => slotOf(n).querySelector<HTMLButtonElement>('.vk-play')!
/** One click; `detail` is its place in a double-click, as the browser counts it. */
const press = (el: Element, detail = 1) =>
  act(async () => {
    fireEvent.click(el, { detail })
  })
const recording = () =>
  [...document.querySelectorAll('.vk-slot.rec .vk-fkey')].map((e) => e.textContent)
const said = () => toasts.map((t) => t.message).join(' | ')

describe('a press on the slot that is recording', () => {
  it('stops and saves the take', async () => {
    await renderKeyer()
    await press(playOf(2))
    expect(recording()).toEqual(['F2'])
    await press(playOf(2))
    expect(
      api.startVoiceRecording,
      'the recorder was started again, which empties it',
    ).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).toHaveBeenCalledWith(2, 'My Call')
    expect(recording()).toEqual([])
    expect(slotOf(2).classList.contains('has')).toBe(true)
    expect(said()).toMatch(/Saved F2/)
  })

  it('does so from the keyboard too (a click with no count)', async () => {
    await renderKeyer()
    await press(playOf(2), 0)
    await press(playOf(2), 0)
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).toHaveBeenCalledTimes(1)
  })

  it('saves a take made over an old recording, and plays nothing', async () => {
    await renderKeyer()
    await press(slotOf(1).querySelector('.vk-tool')!)
    expect(recording()).toEqual(['F1'])
    await press(playOf(1))
    expect(api.stopVoiceRecording).toHaveBeenCalledWith(1, 'CQ')
    expect(api.playVoiceMessage).not.toHaveBeenCalled()
    expect(onPlay, 'a press that saved a take was reported as a play').not.toHaveBeenCalled()
  })

  it('is named by the slot before it is made', async () => {
    await renderKeyer()
    await press(playOf(2))
    expect(playOf(2).title).toBe('Stop recording F2 and save it')
  })
})

describe('a double-click is one press', () => {
  it('on an empty slot it starts a recording and leaves it running', async () => {
    await renderKeyer()
    await press(playOf(2), 1)
    await press(playOf(2), 2)
    expect(recording()).toEqual(['F2'])
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).not.toHaveBeenCalled()
  })

  it('on a recording slot it saves, and never plays what it saved', async () => {
    await renderKeyer()
    await press(playOf(2))
    await press(playOf(2), 1)
    await press(playOf(2), 2)
    expect(api.stopVoiceRecording).toHaveBeenCalledTimes(1)
    expect(
      api.playVoiceMessage,
      'the second click put the new take on the air',
    ).not.toHaveBeenCalled()
    // The next press is a press of its own, and plays.
    await press(playOf(2), 1)
    expect(api.playVoiceMessage).toHaveBeenCalledWith(2)
  })

  it('on a filled slot it plays each click, as before', async () => {
    await renderKeyer()
    await press(playOf(1), 1)
    await press(playOf(1), 2)
    expect(api.playVoiceMessage).toHaveBeenCalledTimes(2)
  })
})

describe('another slot during a recording', () => {
  it('cannot take the recorder: its keys are off and the take runs on', async () => {
    await renderKeyer()
    await press(playOf(2))
    for (const n of [1, 3]) {
      for (const b of slotOf(n).querySelectorAll('.vk-play, .vk-tool')) await press(b)
      await act(async () => {
        fireEvent.keyDown(document.body, { key: `F${n}` })
      })
    }
    expect(recording()).toEqual(['F2'])
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.cancelVoiceRecording).not.toHaveBeenCalled()
    expect(api.playVoiceMessage).not.toHaveBeenCalled()
    await press(screen.getByText('■ Stop & save'))
    expect(api.stopVoiceRecording).toHaveBeenCalledWith(2, 'My Call')
  })
})

describe('an import file the window cannot read', () => {
  const choose = (n: number, file: File) =>
    act(async () => {
      fireEvent.change(slotOf(n).querySelector('input[type="file"]')!, { target: { files: [file] } })
    })
  const unreadable = () => {
    const f = new File(['x'], 'cq.wav')
    f.arrayBuffer = () => Promise.reject(new Error('The file could not be read'))
    return f
  }

  it('says the import failed, and imports nothing', async () => {
    await renderKeyer()
    await choose(2, unreadable())
    expect(api.importVoiceMessage).not.toHaveBeenCalled()
    expect(toasts.map((t) => [t.kind, t.message])).toEqual([
      ['error', 'Could not import the WAV: The file could not be read'],
    ])
  })

  it('leaves a delete of that slot its Undo', async () => {
    await renderKeyer()
    await press(slotOf(1).querySelectorAll('.vk-tool')[2])
    expect(pendingVoiceDeletes().has(1), 'precondition: the delete is waiting').toBe(true)
    await choose(1, unreadable())
    expect(pendingVoiceDeletes().has(1)).toBe(true)
    await act(async () => toasts.find((t) => t.action)?.action?.())
    expect(pendingVoiceDeletes().has(1), 'nothing is left pending for the next test').toBe(false)
  })

  it('imports a file it can read, as before', async () => {
    await renderKeyer()
    const f = new File([], 'cq.wav')
    f.arrayBuffer = async () => new Uint8Array([1, 2, 3]).buffer
    await choose(2, f)
    expect(api.importVoiceMessage).toHaveBeenCalledWith(2, 'My Call', [1, 2, 3])
  })
})
