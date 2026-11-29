// @vitest-environment jsdom
//
// THE KEYER'S NOTES CARRY THEIR WHOLE TEXT AS A TITLE. In the Phone dock's row the contest exchange hint
// and the Flex DAX note share ■ Stop's line, one line each, cut to an ellipsis (radioScreen.css): a line of
// their own pushed every slot above the cell's top edge, out of reach. What the ellipsis cuts, the title
// says: the whole sentence, the exchange in it, and no emphasis markers. Where the note sits and that every
// slot stays clickable is measured in real Chrome (`scripts/browser-probe --desktop radioframe`, check (g)).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import { VoiceKeyer } from './VoiceKeyer'
import { t } from '../i18n'

vi.mock('../api', () => ({
  getVoiceMessages: vi.fn(async () => [{ slot: 1, label: 'CQ', file: '/tmp/cq.wav' }]),
  playVoiceMessage: vi.fn(async () => ({})),
  stopVoice: vi.fn(async () => ({})),
  startVoiceRecording: vi.fn(async () => ({})),
  stopVoiceRecording: vi.fn(async () => []),
  cancelVoiceRecording: vi.fn(async () => ({})),
  clearVoiceMessage: vi.fn(async () => []),
  importVoiceMessage: vi.fn(async () => []),
}))

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("the voice keyer's notes", () => {
  it('the contest hint: its title is the sentence it shows, with the exchange', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} fdExchange="1D WI" />)
    await act(async () => {})
    const hint = view.container.querySelector('.vk-fd-hint') as HTMLElement
    expect(hint).not.toBeNull()
    expect(hint.title).toContain('1D WI')
    expect(hint.title).not.toMatch(/<\/?b>/)
    expect(hint.title.replace(/\s+/g, ' ')).toBe(hint.textContent!.replace(/\s+/g, ' '))
  })

  it('the DAX note: its text carries the title, and Got it stays a button of its own', async () => {
    const view = render(<VoiceKeyer txEnabled keyed={false} voicePlaying={false} flexDaxNote />)
    await act(async () => {})
    await act(async () => {
      fireEvent.keyDown(window, { key: 'F1' })
    })
    const note = view.container.querySelector('.vk-flex-dax-note') as HTMLElement
    expect(note).not.toBeNull()
    const text = note.querySelector('.vk-note-text') as HTMLElement
    expect(text.title).toBe(t('phone.keyer.flexDax.note'))
    expect(text.textContent).toBe(t('phone.keyer.flexDax.note'))
    expect(text.contains(note.querySelector('button'))).toBe(false)
  })
})
