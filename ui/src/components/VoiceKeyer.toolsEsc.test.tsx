// @vitest-environment jsdom
//
// ESC FOLDS A SLOT'S TOOLS. In the Phone dock's row a slot's tools (● ⤓ ✕) are folded to a handle and open while a
// tool holds the focus (radioScreen.css), so Tab reaches and opens them. Esc there gives the focus to the slot's
// Play, which folds them, and plays nothing. The window's Esc stop still runs. The fold itself is CSS and is measured
// in real Chrome (`scripts/browser-probe --desktop radioframe`, check (g)).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { VoiceKeyer } from './VoiceKeyer'

// jsdom has no PointerEvent, so testing-library's pointer events carry no pointerType. React builds onPointerLeave
// from pointerout (with the element the pointer went to), never from a native pointerleave: fire that, as a browser does.
class TestPointerEvent extends MouseEvent {
  pointerType: string
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init)
    this.pointerType = init.pointerType ?? 'mouse'
  }
}
;(globalThis as unknown as { PointerEvent: unknown }).PointerEvent ??= TestPointerEvent
function leaveWith(el: Element, pointerType: string) {
  act(() => {
    fireEvent.pointerOut(el, { pointerType, relatedTarget: document.body, bubbles: true })
  })
}

const { playVoiceMessage, stopVoice } = vi.hoisted(() => ({
  playVoiceMessage: vi.fn(async () => ({})),
  stopVoice: vi.fn(async () => ({})),
}))

vi.mock('../api', () => ({
  getVoiceMessages: vi.fn(async () => [
    { slot: 1, label: 'CQ', file: '/tmp/cq.wav' },
    { slot: 2, label: 'My Call', file: '/tmp/mc.wav' },
  ]),
  playVoiceMessage,
  stopVoice,
  startVoiceRecording: vi.fn(async () => ({})),
  stopVoiceRecording: vi.fn(async () => []),
  cancelVoiceRecording: vi.fn(async () => ({})),
  clearVoiceMessage: vi.fn(async () => []),
  importVoiceMessage: vi.fn(async () => []),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("a voice keyer slot's tools", () => {
  it('Esc on a tool puts the focus on that slot’s Play, and plays nothing', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
    await act(async () => {})
    const slot = view.container.querySelectorAll('.vk-slot')[1] as HTMLElement
    const record = slot.querySelector<HTMLButtonElement>('.vk-tools .vk-tool')!
    record.focus()
    expect(document.activeElement).toBe(record)
    await act(async () => {
      fireEvent.keyDown(record, { key: 'Escape' })
    })
    expect(document.activeElement).toBe(slot.querySelector('.vk-play'))
    expect(playVoiceMessage).not.toHaveBeenCalled()
    expect(stopVoice, "the window's Esc stop still runs").toHaveBeenCalled()
  })

  it('other keys on a tool leave the focus where it is', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
    await act(async () => {})
    const record = view.container.querySelector<HTMLButtonElement>('.vk-slot .vk-tools .vk-tool')!
    record.focus()
    fireEvent.keyDown(record, { key: 'a' })
    expect(document.activeElement).toBe(record)
  })

  // THE HANDLE IS A TOGGLE: the tools open on a click on ⋯ and on nothing the pointer merely passes over. Open, they reach
  // over the next slot's Play, so a slide across the keyer that opened them put ✕ under the Play then clicked.
  it('⋯ opens and closes them; hover does not; Esc, a press outside and the pointer leaving close them', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
    await act(async () => {})
    const slot = view.container.querySelectorAll('.vk-slot')[1] as HTMLElement
    const tools = slot.querySelector('.vk-tools') as HTMLElement
    const handle = tools.querySelector<HTMLButtonElement>('.vk-tools-handle')!
    expect(handle.getAttribute('aria-label')).toBe('Record, import or clear F2')
    const open = () => tools.classList.contains('open')
    fireEvent.pointerEnter(tools)
    fireEvent.pointerOver(handle)
    expect(open(), 'pointing at the handle opens nothing').toBe(false)
    fireEvent.click(handle)
    expect(open()).toBe(true)
    expect(handle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(handle)
    expect(open(), 'a second click closes them').toBe(false)
    fireEvent.click(handle)
    fireEvent.keyDown(handle, { key: 'Escape' })
    expect(open(), 'Esc closes them').toBe(false)
    expect(document.activeElement).toBe(slot.querySelector('.vk-play'))
    fireEvent.click(handle)
    fireEvent.pointerDown(view.container.querySelectorAll('.vk-slot')[0].querySelector('.vk-play')!)
    expect(open(), 'a press outside closes them').toBe(false)
    fireEvent.click(handle)
    leaveWith(tools, 'mouse')
    expect(open(), 'the pointer leaving closes them').toBe(false)
    expect(playVoiceMessage).not.toHaveBeenCalled()
  })

  // THE KEYBOARD AND TOUCH PATHS THAT LEFT THEM OPEN. Enter on ⋯ (a button's click) opens; the focus moving out of the
  // tools (Tab to Play, Shift+Tab to the slot before) closes. A touch's pointerleave comes before its click, so it is not
  // a leave: a second tap on ⋯ closes. A focus alone (a key after a mouse click on ⋯) opens nothing.
  it('Enter on ⋯ opens; the focus leaving the tools closes them; a touch leave does not; a focus alone opens nothing', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
    await act(async () => {})
    const slot = view.container.querySelectorAll('.vk-slot')[1] as HTMLElement
    const tools = slot.querySelector('.vk-tools') as HTMLElement
    const handle = tools.querySelector<HTMLButtonElement>('.vk-tools-handle')!
    const open = () => tools.classList.contains('open')
    expect(tools.firstElementChild, '⋯ is first in the tools, so Tab goes ⋯, then the tools, then Play').toBe(handle)
    act(() => handle.focus())
    expect(open(), 'a focus on ⋯ opens nothing').toBe(false)
    fireEvent.click(handle)
    expect(open()).toBe(true)
    const record = tools.querySelector<HTMLButtonElement>('.vk-tool')!
    act(() => record.focus())
    expect(open(), 'the focus moving within the tools keeps them open').toBe(true)
    act(() => slot.querySelector<HTMLButtonElement>('.vk-play')!.focus())
    expect(open(), 'Tab on to Play closes them').toBe(false)
    act(() => handle.focus())
    fireEvent.click(handle)
    act(() => view.container.querySelectorAll<HTMLButtonElement>('.vk-slot')[0].querySelector<HTMLButtonElement>('.vk-play')!.focus())
    expect(open(), 'Shift+Tab to the slot before closes them').toBe(false)
    fireEvent.click(handle)
    leaveWith(tools, 'touch')
    expect(open(), "a touch's leave is not a leave").toBe(true)
    fireEvent.click(handle)
    expect(open(), 'the second tap on ⋯ closes them').toBe(false)
    expect(playVoiceMessage).not.toHaveBeenCalled()
  })

  // WHICH LEAVE CLOSES THEM: a mouse's, which can hover, and only a mouse's. A touch, and a pen that does not hover,
  // send their leave before their click, so a leave there would close what the tap then reopens.
  for (const [pointerType, closes] of [['mouse', true], ['touch', false], ['pen', false]] as const) {
    it(`a ${pointerType} leaving the open tools ${closes ? 'closes' : 'does not close'} them`, async () => {
      const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} />)
      await act(async () => {})
      const tools = view.container.querySelectorAll('.vk-slot')[1].querySelector('.vk-tools') as HTMLElement
      fireEvent.click(tools.querySelector('.vk-tools-handle')!)
      expect(tools.classList.contains('open')).toBe(true)
      leaveWith(tools, pointerType)
      expect(tools.classList.contains('open')).toBe(!closes)
    })
  }
})
