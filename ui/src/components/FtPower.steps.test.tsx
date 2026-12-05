// @vitest-environment jsdom
//
// FT'S DRIVE TAKES ONE-PERCENT STEPS (#626). The Drive slider runs on a square law (slider position² = level), so one
// step of the slider is a different number of percent at each end of its travel, and the arrow keys were the only fine
// control. − and + beside it move the DISPLAYED drive by exactly one percent, clamped to 0–100 %. Drive is a level on
// the transmit path: the buttons call the same handler as the slider and key nothing.
//
// Pinned on FT's own control (FtPower, as the FT screen draws it) and, so the buttons stay FT's, on the shared slider
// as every other cockpit draws it.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import { FtPower } from './ftScreen'
import { CockpitPower } from './CockpitHeader'
import type { RadioStatus } from '../types'

afterEach(cleanup)

const radio = (txLevel: number | null) => ({ txLevel, amp: null, transmitting: false, tuning: false, rigKeyed: false }) as unknown as RadioStatus

function drawFt(txLevel: number | null) {
  const onSet = vi.fn()
  const r = render(<FtPower radio={radio(txLevel)} onSetTxLevel={onSet} />)
  return { onSet, ...r }
}
const down = () => screen.getByRole('button', { name: 'Drive down 1%' })
const up = () => screen.getByRole('button', { name: 'Drive up 1%' })
const readout = () => document.querySelector('.cockpit-pwr-val')!.textContent

describe("FT's Drive − / +", () => {
  it('steps the shown percentage by exactly one, each way', () => {
    const { onSet } = drawFt(0.42)
    expect(readout()).toBe('42%')
    fireEvent.click(up())
    expect(onSet).toHaveBeenCalledTimes(1)
    expect(Math.round(onSet.mock.calls[0][0] * 100)).toBe(43)
    fireEvent.click(down())
    expect(Math.round(onSet.mock.calls[1][0] * 100)).toBe(41)
  })

  it('steps from the percentage on screen, not the level under it', () => {
    // 0.426 shows as 43 %: + lands on 44 % (0.44), not 43.6 %.
    const { onSet } = drawFt(0.426)
    expect(readout()).toBe('43%')
    fireEvent.click(up())
    expect(onSet.mock.calls[0][0]).toBeCloseTo(0.44, 10)
    fireEvent.click(down())
    expect(onSet.mock.calls[1][0]).toBeCloseTo(0.42, 10)
  })

  it('the readout follows: one press of + is one percent more on screen', () => {
    const { onSet, rerender } = drawFt(0.07)
    fireEvent.click(up())
    rerender(<FtPower radio={radio(onSet.mock.calls[0][0])} onSetTxLevel={onSet} />)
    expect(readout()).toBe('8%')
  })

  it('stops at 0 % and 100 %', () => {
    const lo = drawFt(0)
    fireEvent.click(down())
    expect(lo.onSet).not.toHaveBeenCalled()
    fireEvent.click(up())
    expect(lo.onSet.mock.calls[0][0]).toBeCloseTo(0.01, 10)
    cleanup()
    const hi = drawFt(1)
    fireEvent.click(up())
    expect(hi.onSet).not.toHaveBeenCalled()
    fireEvent.click(down())
    expect(hi.onSet.mock.calls[0][0]).toBeCloseTo(0.99, 10)
  })

  it('are buttons in the tab order, with a tooltip, beside a slider that keeps its name', () => {
    drawFt(0.5)
    for (const b of [down(), up()]) {
      expect(b.tagName).toBe('BUTTON')
      expect(b.getAttribute('type')).toBe('button')
      expect(b.tabIndex).toBe(0)
      expect(b.hasAttribute('disabled')).toBe(false)
      expect(b.getAttribute('title')).toBe(b.getAttribute('aria-label'))
    }
    // The buttons stand outside the slider's <label>: inside it, the first of them would be what the label names
    // and what a click on the word "Drive" presses.
    expect(screen.getByRole('slider', { name: 'Drive' })).toBeTruthy()
    expect(down().closest('label')).toBeNull()
  })

  it('are disabled while the station has not reported its drive', () => {
    const { onSet } = drawFt(null)
    expect(down().hasAttribute('disabled')).toBe(true)
    expect(up().hasAttribute('disabled')).toBe(true)
    fireEvent.click(up())
    expect(onSet).not.toHaveBeenCalled()
  })
})

describe('the shared slider on the other cockpits', () => {
  it('draws no step buttons unless asked', () => {
    render(<CockpitPower power={{ value: 0.5, unit: 'drive', onChange: vi.fn(), label: 'Drive' }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
