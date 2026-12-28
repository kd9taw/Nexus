// @vitest-environment jsdom
//
// The docked contact card: reads the contact it is given, hands it to the card or the form, and draws no
// control while no contact is picked.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { LogContactDock } from './LogContactDock'
import type { LoggedQso } from '../types'

const Q = {
  id: 'a', call: 'JA1XYZ', grid: 'PM95', band: '20m', freqMhz: 14.074, mode: 'FT8', rstSent: '-10', rstRcvd: '-12',
  name: 'Taro', qth: null, comment: 'Big signal', notes: null, country: 'Japan', entity: 'Japan', whenUnix: 1_790_000_000,
  confirmed: true, awardConfirmed: true, qslRcvd: { card: false, lotw: true, eqsl: false, qrz: false },
} as unknown as LoggedQso

afterEach(cleanup)

describe('the docked contact card', () => {
  it('with no contact picked, says how to pick one and draws no control', () => {
    const { container } = render(<LogContactDock q={null} onOpen={vi.fn()} onEdit={vi.fn()} onClose={vi.fn()} />)
    expect(container.querySelectorAll('button, input, select, textarea, a')).toHaveLength(0)
    expect(container.textContent).toMatch(/arrow keys/)
  })

  it('reads the contact whole: call, place, facts and every service in words', () => {
    render(<LogContactDock q={Q} onOpen={vi.fn()} onEdit={vi.fn()} onClose={vi.fn()} />)
    const card = screen.getByRole('complementary', { name: 'Contact' })
    expect(card.textContent).toContain('JA1XYZ')
    expect(card.textContent).toContain('Japan · PM95')
    expect(card.textContent).toContain('20m · 14.0740')
    expect(card.textContent).toContain('Big signal')
    expect(card.textContent).toContain('LoTW confirmed (award-eligible)')
    for (const s of ['QRZ: ', 'eQSL: ', 'Club Log: ', 'Paper QSL: ']) expect(card.textContent).toContain(s)
  })

  it("hands the contact to the full card and to the edit form, and to nothing else", () => {
    const onOpen = vi.fn()
    const onEdit = vi.fn()
    render(<LogContactDock q={Q} onOpen={onOpen} onEdit={onEdit} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open card' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit JA1XYZ' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledTimes(1)
  })
})
