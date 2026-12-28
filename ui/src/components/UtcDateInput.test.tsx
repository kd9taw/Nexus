// @vitest-environment jsdom
//
// THE UTC DATE BOX (#766): the date order changed in Settings while something is typed in the box.
// The box hands its form an ISO day or the text as typed; the day meant when it was typed is the only
// one it may ever hand over.
import { useState } from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UtcDateInput } from './UtcDateInput'
import { setDateFormatMirror } from '../features/dateFormat'

let held = ''
function Form({ start = '' }: { start?: string }) {
  const [v, setV] = useState(start)
  held = v
  return <UtcDateInput aria-label="d" value={v} onChange={setV} />
}
const box = () => screen.getByLabelText('d') as HTMLInputElement
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const choose = (fmt: string) => act(() => setDateFormatMirror(fmt))

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the date order changes while the box holds something', () => {
  it('a whole date stays its day through every order', () => {
    choose('dmy')
    render(<Form />)
    type('03-04-2026')
    for (const [fmt, shown] of [['mdy', '04-03-2026'], ['iso', '2026-04-03'], ['auto', '2026-04-03'], ['dmy', '03-04-2026']]) {
      choose(fmt)
      expect(box().value).toBe(shown)
      expect(held).toBe('2026-04-03')
    }
  })

  it('a date begun day first is finished day first, and then shown month first', () => {
    choose('dmy')
    render(<Form />)
    type('03-04-202')
    choose('mdy')
    type('03-04-2026')
    expect(held).toBe('2026-04-03')
    expect(box().value).toBe('04-03-2026')
  })

  it('a date begun again after the change is read in the new order', () => {
    choose('dmy')
    render(<Form />)
    type('03-04-202')
    choose('mdy')
    type('')
    type('03-04-2026')
    expect(held).toBe('2026-03-04')
  })

  it('a whole date the old order refused is read once an order that takes it is chosen', () => {
    choose('mdy')
    render(<Form />)
    type('25-04-2026')
    expect(held).toBe('25-04-2026')
    choose('dmy')
    expect(held).toBe('2026-04-25')
  })

  it('an unfinished date is never handed over as a day', () => {
    choose('dmy')
    render(<Form start="2026-04-03" />)
    for (const t of ['03-04-202', '03-0-2026', '3-04-2026', '']) {
      type(t)
      expect(held).toBe(t)
      expect(box().value).toBe(t)
    }
  })
})
