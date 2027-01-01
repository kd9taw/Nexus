// @vitest-environment jsdom
//
// #711: with a Cyrillic or Greek keyboard layout on, the log form's Call box types the Latin letter on
// the key that was pressed, so an operator need not switch layout for every callsign. Only that box,
// and only a letter that is not Latin: a French or Dvorak keyboard types what it always did.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LogEntry } from './LogEntry'
import { EN } from '../i18n'
import type { AppSnapshot } from '../types'

vi.mock('../api', () => ({
  logQso: vi.fn(() => Promise.resolve({})),
  lookupPark: vi.fn(() => Promise.resolve(null)),
  lookupParkLive: vi.fn(() => Promise.resolve(null)),
  qrzLookup: vi.fn(() => Promise.resolve(null)),
  resolveEntity: vi.fn(() => Promise.resolve(null)),
  searchParks: vi.fn(() => Promise.resolve([])),
  setCwPeerInfo: vi.fn(() => Promise.resolve()),
  setLogFormGrid: vi.fn(() => Promise.resolve()),
}))

const snap = { radio: { band: '20m', dialMhz: 14.2 }, hunt: null } as unknown as AppSnapshot

function strip(props: { callIsSent?: boolean } = {}) {
  render(
    <LogEntry
      onOpenLogbook={() => {}}
      snap={snap}
      mode="SSB"
      defaultRst="59"
      exchange="terrestrial"
      titled={false}
      onSpot={() => {}}
      pendingWork={null}
      onConsumeWork={() => {}}
      {...props}
    />,
  )
}
const call = () => document.querySelector('input.le-call') as HTMLInputElement
const name = () => screen.getByPlaceholderText(EN['logEntry.name.placeholder']) as HTMLInputElement

type Press = [key: string, code: string]
/** Keys as a browser types them: keydown, the character at the caret, then `input`. */
function press(el: HTMLInputElement, keys: Press[], held: { shiftKey?: boolean } = {}) {
  el.focus()
  for (const [key, code] of keys) {
    act(() => {
      fireEvent.keyDown(el, { key, code, ...held })
      el.setRangeText(key, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
}

// R1ABC on a Russian keyboard: К is on R, Ф on A, И on B, С on C.
const RUSSIAN: Press[] = [['к', 'KeyR'], ['1', 'Digit1'], ['ф', 'KeyA'], ['и', 'KeyB'], ['с', 'KeyC']]

afterEach(cleanup)

describe('the Call box under another keyboard layout', () => {
  it('a Russian layout types the Latin letters on the keys', () => {
    strip()
    press(call(), RUSSIAN)
    expect(call().value).toBe('R1ABC')
  })

  it('a Greek layout too, whose Q key types a punctuation mark', () => {
    strip()
    press(call(), [['σ', 'KeyS'], ['ω', 'KeyV'], ['1', 'Digit1'], [';', 'KeyQ'], ['ς', 'KeyW']])
    expect(call().value).toBe('SV1QW')
    press(call(), [[':', 'KeyQ'], ['Ψ', 'KeyC']], { shiftKey: true })
    expect(call().value).toBe('SV1QWQC')
  })

  it('an Arabic key that types two characters is still one letter', () => {
    strip()
    press(call(), [['ش', 'KeyA'], ['لا', 'KeyB'], ['ؤ', 'KeyC']])
    expect(call().value).toBe('ABC')
  })

  it('a prefix typed in front of a suffix keeps the caret', () => {
    strip()
    press(call(), [['ф', 'KeyA'], ['и', 'KeyB']])
    call().setSelectionRange(0, 0)
    press(call(), [['к', 'KeyR']])
    expect([call().value, call().selectionStart]).toEqual(['RAB', 1])
  })

  it('a Latin layout types its own letters, whatever key they stand on', () => {
    strip()
    // French: A is on the Q key. Dvorak: a comma is on W. German: ö has no key of its own in a call.
    press(call(), [['a', 'KeyQ'], ['z', 'KeyW'], [',', 'KeyW'], ['é', 'KeyE']])
    expect(call().value).toBe('AZ,É')
  })

  it('a keyboard that does not say which key it was types as before', () => {
    strip()
    press(call(), [['ф', '']])
    expect(call().value).toBe('Ф')
  })

  it('pasted text and the other boxes stay as they are', () => {
    strip()
    press(call(), [['ф', 'KeyA']])
    act(() => {
      fireEvent.keyDown(call(), { key: 'v', code: 'KeyV', ctrlKey: true })
    })
    fireEvent.change(call(), { target: { value: 'Aф' } }) // the letter of the key before it, as that key typed it
    expect(call().value).toBe('AФ')
    press(name(), [['И', 'KeyB'], ['в', 'KeyD']])
    expect(name().value).toBe('Ив')
  })

  it('a log form whose call the cockpit transmits types as before', () => {
    strip({ callIsSent: true })
    press(call(), RUSSIAN)
    expect(call().value).toBe('К1ФИС')
  })
})
