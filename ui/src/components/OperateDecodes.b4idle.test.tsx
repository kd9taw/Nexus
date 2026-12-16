// @vitest-environment jsdom
//
// #680: under the B4 chip the −B4 modifier does nothing (B4 shows exactly the stations −B4 would
// hide), but it kept its full "on" look, so an operator read it as switched on and working. Under
// B4 it must read as idle: not lit, not pressed, dimmed by the sheet's own disabled rule, and with
// a tooltip saying it applies outside B4. Leaving B4 gives it back its real state.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { OperateDecodes } from './OperateDecodes'
import type { DecodeRow } from '../types'

vi.mock('../api', () => ({ openQrzPage: vi.fn() }))

const decode = (over: Partial<DecodeRow> = {}): DecodeRow => ({
  from: 'W1AW',
  snr: -12,
  dtSec: 0.2,
  freqHz: 1200,
  message: 'CQ W1AW FN31',
  isCq: true,
  directedToMe: false,
  worked: false,
  tier: 'FT8',
  rv: 0,
  ...over,
})

function mount() {
  return render(
    <OperateDecodes
      decodes={[decode(), decode({ from: 'PD2BS', message: 'CQ PD2BS JO21', freqHz: 900, worked: true })]}
      slot={100}
      rxOffsetHz={1200}
      band="20m"
      tier="FT8"
      harqRescues={0}
      onCall={() => {}}
    />,
  )
}

const chip = (label: string) => screen.getByRole('button', { name: label }) as HTMLButtonElement

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.decodes.hideB4', '1') // −B4 switched on, as the reporter had it
})
afterEach(cleanup)

describe('−B4 under the B4 chip (#680)', () => {
  it('reads as on while it works, idle under B4, and on again once B4 is left', () => {
    mount()
    // Positive control: on the All chip −B4 works and looks it.
    expect(chip('−B4').classList.contains('active')).toBe(true)
    expect(chip('−B4').getAttribute('aria-pressed')).toBe('true')
    expect(chip('−B4').disabled).toBe(false)

    fireEvent.click(chip('B4'))
    const idle = chip('−B4')
    expect(idle.disabled).toBe(true)
    expect(idle.classList.contains('active'), 'lit while it does nothing').toBe(false)
    expect(idle.getAttribute('aria-pressed'), 'announced as pressed while it does nothing').toBe('false')
    expect(idle.title).toMatch(/outside B4/i)
    // B4 still shows the worked station the chip exists to show.
    expect(screen.queryByText(/PD2BS/)).not.toBeNull()

    // Its own setting was never changed: back on CQ it is on again and hides the worked CQ.
    fireEvent.click(chip('CQ'))
    expect(chip('−B4').classList.contains('active')).toBe(true)
    expect(chip('−B4').getAttribute('aria-pressed')).toBe('true')
    expect(chip('−B4').disabled).toBe(false)
    expect(localStorage.getItem('nexus.decodes.hideB4')).toBe('1')
    expect(screen.queryByText(/PD2BS/)).toBeNull()
  })

  it('is dimmed by the stylesheet while disabled, and only then', () => {
    // The real sheet, cascaded by the DOM: a dead or outranked rule leaves the opacity at 1.
    const css = readFileSync(resolve(process.cwd(), 'src', 'styles.css'), 'utf8')
    const style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
    try {
      mount()
      expect(Number(getComputedStyle(chip('−B4')).opacity || '1')).toBe(1)
      fireEvent.click(chip('B4'))
      expect(Number(getComputedStyle(chip('−B4')).opacity)).toBeLessThan(0.7)
    } finally {
      style.remove()
    }
  })
})
