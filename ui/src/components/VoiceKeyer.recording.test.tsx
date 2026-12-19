// @vitest-environment jsdom
//
// A TAKE IN PROGRESS IS NEVER THROWN AWAY OR PUT ON THE AIR BY A PRESS ON THE KEYS, AND AN IMPORT NEVER FAILS IN SILENCE.
// Starting a recording empties the recorder, and a press on the slot that was recording started it again: the take was
// gone, nothing was saved and nothing was said. Every slot key is off while one records, and ■ Stop & save is the only way
// to save: a key that saved as well would play the take on its next press, which Enter held down makes by itself. An
// import whose file the window could not read said nothing at all; it now says so, as every other import failure does.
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

/** A key pressed (or, with `repeat`, held) where the focus is, as a browser works it: Enter clicks the focused button on
 *  every key-down, a held key's repeats included; Space clicks it on the release. A disabled button takes neither.
 *  jsdom leaves the focus on a button that is disabled, which is the worst case: it has it again once enabled. */
const key = (k: 'Enter' | ' ' | `F${number}`, repeat = false) =>
  act(async () => {
    const el = document.activeElement ?? document.body
    const on = el instanceof HTMLButtonElement && !el.disabled
    if (fireEvent.keyDown(el, { key: k, repeat }) && k === 'Enter' && on) fireEvent.click(el, { detail: 0 })
    if (repeat) return
    if (fireEvent.keyUp(el, { key: k }) && k === ' ' && on) fireEvent.click(el, { detail: 0 })
  })
const saveKey = () => screen.getByText('■ Stop & save')
const nothingOnAir = (what: string) => {
  expect(api.playVoiceMessage, `${what}: a message went on the air`).not.toHaveBeenCalled()
  expect(onPlay, `${what}: a play was reported`).not.toHaveBeenCalled()
}

/** One press on slot `n`'s key, the `i`th in a row, by each way there is. */
const WAYS: [string, (n: number, i: number) => Promise<unknown>][] = [
  ['Enter', (n) => (playOf(n).focus(), key('Enter'))],
  ['Space', (n) => (playOf(n).focus(), key(' '))],
  ['a mouse click of its own', (n) => press(playOf(n), 1)],
  ['a mouse double-click', (n, i) => press(playOf(n), i + 1)],
  [
    'a touch',
    async (n) => {
      fireEvent.pointerDown(playOf(n), { pointerType: 'touch' })
      fireEvent.pointerUp(playOf(n), { pointerType: 'touch' })
      await press(playOf(n))
    },
  ],
  ['its F-key', (n) => key(`F${n}`)],
]

describe('no press on a slot key while one records', () => {
  it('every slot key is off, the recording one too, and on again once saved', async () => {
    await renderKeyer()
    await press(playOf(2))
    expect([1, 2, 3].map((n) => playOf(n).disabled)).toEqual([true, true, true])
    await press(saveKey())
    expect([1, 2, 3].map((n) => playOf(n).disabled)).toEqual([false, false, false])
  })

  for (const [way, go] of WAYS) {
    it.each([
      ['the recording slot, empty before', 2, 2],
      ['the recording slot, over an old message', 1, 1],
      ['a filled slot beside it', 2, 1],
      ['an empty slot beside it', 2, 3],
    ])(`${way}, pressed again and again on %s: the take runs on, nothing plays`, async (_where, rec, on) => {
      await renderKeyer()
      await press(slotOf(rec).querySelector('.vk-tool')!)
      expect(recording()).toEqual([`F${rec}`])
      for (let i = 0; i < 3; i++) await go(on, i)
      expect(recording()).toEqual([`F${rec}`])
      expect(api.startVoiceRecording, 'started again, which empties the recorder').toHaveBeenCalledTimes(1)
      expect(api.stopVoiceRecording).not.toHaveBeenCalled()
      nothingOnAir(way)
    })
  }

  it.each(WAYS.slice(0, 5))('%s, twice on an empty slot: it starts one recording', async (way, go) => {
    await renderKeyer()
    for (let i = 0; i < 2; i++) await go(2, i)
    expect(recording()).toEqual(['F2'])
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).not.toHaveBeenCalled()
    nothingOnAir(way)
  })
})

describe('■ Stop & save is the one way to save, and its press plays nothing', () => {
  it('Enter held down on an empty slot, through a save: one recording, one save, nothing on the air', async () => {
    await renderKeyer()
    playOf(2).focus()
    await key('Enter', true)
    for (let i = 0; i < 5; i++) await key('Enter', true)
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(api.stopVoiceRecording).not.toHaveBeenCalled()
    await press(saveKey())
    expect(slotOf(2).classList.contains('has')).toBe(true)
    expect(playOf(2).disabled).toBe(false)
    expect(document.activeElement, 'the focus came back to the key by itself').toBe(document.body)
    for (let i = 0; i < 5; i++) await key('Enter', true)
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    nothingOnAir('Enter held')
  })

  it.each([2, 1])('Enter held down or pressed again on ■ Stop & save of F%i saves once and plays nothing', async (n) => {
    await renderKeyer()
    await press(slotOf(n).querySelector('.vk-tool')!)
    saveKey().focus()
    await key('Enter')
    for (const held of [true, true, false, false]) await key('Enter', held)
    expect(api.stopVoiceRecording.mock.calls).toEqual([[n, n === 1 ? 'CQ' : 'My Call']])
    expect(api.startVoiceRecording).toHaveBeenCalledTimes(1)
    expect(recording()).toEqual([])
    nothingOnAir('Enter on Stop & save')
  })

  it('the next press on the saved slot is a press of its own, and plays it', async () => {
    await renderKeyer()
    await press(playOf(2))
    await press(saveKey())
    nothingOnAir('the save')
    await press(playOf(2))
    expect(api.playVoiceMessage.mock.calls).toEqual([[2]])
  })

  it('Esc and ■ Stop stop playback and leave the take running', async () => {
    await renderKeyer()
    await press(playOf(2))
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    await press(screen.getByText('■ Stop'))
    expect(api.stopVoice).toHaveBeenCalledTimes(2)
    expect(recording()).toEqual(['F2'])
    nothingOnAir('Esc and Stop')
  })
})

describe('a filled slot with nothing recording', () => {
  it.each(WAYS)('%s plays it, each press', async (_way, go) => {
    await renderKeyer()
    for (let i = 0; i < 2; i++) await go(1, i)
    expect(api.playVoiceMessage.mock.calls).toEqual([[1], [1]])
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
