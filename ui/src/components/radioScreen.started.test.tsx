// @vitest-environment jsdom
//
// THE FOLDED FORM KEY SAYS A CONTACT IS STARTED (#737). Folded, the log line has no Start button, so the key that
// opens the form carries the mark: the start time in the room "Form ▴" had, filled in the accent. Its width is the
// wider of the two faces at all times, so the mark moves nothing in the line (the measured half of that is
// probe/started-probe.mjs).
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { RadioDockLog } from './radioScreen'
import { BLANK_LINE, writeLogDraft, type LogDraft } from '../features/logDraft'
import { TOKENS, css, loadSheets } from '../cssCascade.testkit'

const START = 1_790_001_200 // 14:33 UTC
const line = (over: Partial<LogDraft> = {}): LogDraft => ({ ...BLANK_LINE, call: 'K1ABC', enteredUnix: START, startedUnix: START, ...over })
const keep = (key: string, l: LogDraft | null) => act(() => writeLogDraft(key, l))
const btn = () => document.querySelector<HTMLButtonElement>('.radio-dock-formbtn')!
const face = () => [...btn().querySelectorAll('.radio-dock-formfaces > *')].filter((f) => !f.hasAttribute('data-off')).map((f) => f.textContent)
const mount = (screen: 'phone' | 'cw' = 'phone') => render(<RadioDockLog screen={screen}><i /></RadioDockLog>)

beforeAll(() => {
  loadSheets(['styles.css', 'components/radioScreen.css'])
  // The accent is each theme's own, which the kit's token table does not hold: named, to be read back.
  TOKENS.set('--accent', 'ACCENT')
  TOKENS.set('--accent-ink', 'ACCENT INK')
})
beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the Form key', () => {
  it('reads the start time while the started contact waits, and "Form ▴" again once it is logged or cleared', () => {
    mount()
    expect(face()).toEqual(['Form ▴'])
    expect(btn().hasAttribute('data-started')).toBe(false)
    keep('phone', line())
    expect(face()).toEqual(['14:33 ▴'])
    expect(btn().hasAttribute('data-started')).toBe(true)
    expect(css(btn(), 'background-color')).toBe('ACCENT')
    expect(css(btn(), 'color')).toBe('ACCENT INK')
    const words = 'Contact with K1ABC started 14:33 UTC, not logged yet. Open the full log form'
    expect(btn().title).toBe(words)
    expect(btn().getAttribute('aria-label')).toBe(words)
    keep('phone', null)
    expect(face()).toEqual(['Form ▴'])
    expect(btn().hasAttribute('data-started')).toBe(false)
    expect(btn().getAttribute('aria-label')).toBeNull()
  })

  it('is plain for a contact nobody started, for an empty line, for one a band change set aside, and for the other screen’s', () => {
    mount('phone')
    for (const [what, key, l] of [
      ['not started', 'phone', line({ startedUnix: null })],
      ['no call', 'phone', { ...BLANK_LINE, name: 'Ann', startedUnix: START }],
      ['set aside', 'phone', { ...BLANK_LINE, bandCleared: { line: line(), context: { band: '20m', freqMhz: 14.25, mode: 'SSB' } } }],
      ['CW’s', 'cw', line()],
    ] as const) {
      keep(key, l)
      expect(face(), what).toEqual(['Form ▴'])
      expect(btn().hasAttribute('data-started'), what).toBe(false)
    }
  })

  it('open, the key is as it always was: the form’s own Start button carries the mark', () => {
    mount()
    keep('phone', line())
    fireEvent.click(btn())
    expect(btn().getAttribute('aria-expanded')).toBe('true')
    expect(face()).toEqual(['Form ▴'])
    expect(btn().title).toBe('Close the full log form')
  })

  it('holds both faces in one cell at all times, the one not shown unseen and unread, so its width never changes', () => {
    mount()
    const check = () => {
      const faces = [...btn().querySelectorAll('.radio-dock-formfaces > *')]
      expect(faces).toHaveLength(2)
      for (const f of faces) expect(css(f, 'grid-area')).toMatch(/^1 \/ 1/)
      const off = faces.filter((f) => f.hasAttribute('data-off'))
      expect(off).toHaveLength(1)
      expect(css(off[0], 'visibility')).toBe('hidden')
      expect(off[0].getAttribute('aria-hidden')).toBe('true')
      return css(btn(), 'font-weight')
    }
    const before = check()
    keep('phone', line())
    expect(check()).toBe(before)
  })
})
