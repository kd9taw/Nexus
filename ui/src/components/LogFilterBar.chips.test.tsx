// @vitest-environment jsdom
//
// The active-filter chips: every set field shows beside Filters, and its × clears that field alone.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { filterChips, LogFilterBar } from './LogFilterBar'

afterEach(cleanup)

describe('the active-filter chips', () => {
  it('name each set field with its value, the dates as UTC days', () => {
    const labels = filterChips({ band: '20m', mode: 'CW', fromUnix: 1_790_035_200, toUnix: 1_790_121_600, qsl: { lotw: 'confirmed' } }).map((c) => c.label)
    expect(labels).toEqual(['Band 20m', 'Mode CW', 'From (UTC) 2026-09-22', 'To (UTC) 2026-09-22', 'LoTW Confirmed'])
  })

  it('clear one field and keep the rest', () => {
    const onChange = vi.fn()
    render(<LogFilterBar filter={{ band: '20m', mode: 'CW' }} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove the filter Band 20m' }))
    expect(onChange).toHaveBeenCalledWith({ mode: 'CW' })
  })

  it('show nothing when no field is set', () => {
    render(<LogFilterBar filter={{}} onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Remove the filter/ })).toBeNull()
  })
})
