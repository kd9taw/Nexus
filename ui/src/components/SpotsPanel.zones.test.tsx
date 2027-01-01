// @vitest-environment jsdom
//
// #811: "Heard in my CQ zone" and "Heard in my ITU zone" stand beside "Heard on my continent" and work
// as it does, each on its own, but start off: a zone is a much smaller place than a continent.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import type { SpotRow } from '../types'

const spot = (call: string, cq: boolean | undefined, itu: boolean | undefined): SpotRow =>
  ({
    call,
    entity: 'Japan',
    zone: 25,
    band: '20m',
    freqMhz: 14.074,
    mode: 'Digital',
    submode: 'FT8',
    spotter: 'W3LPL',
    corroborators: [],
    ageSecs: 60,
    comment: '',
    licensed: true,
    spotterLocal: true,
    spotterInMyCqZone: cq,
    spotterInMyItuZone: itu,
  }) as unknown as SpotRow

const SPOTS = [
  spot('K1BOTH', true, true),
  spot('K1CQ', true, false),
  spot('K1ITU', false, true),
  spot('K1NONE', false, false),
  // An older station, which does not say: kept, as with the continent.
  spot('K1OLD', undefined, undefined),
]
const open = () =>
  render(<SpotsPanel spots={SPOTS} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} />)
const shown = () => SPOTS.map((s) => s.call).filter((c) => screen.queryByText(c) != null)
const chip = (name: string) => screen.getByRole('button', { name })

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
})

describe('the zone filters', () => {
  it('start off', () => {
    open()
    expect(chip('Heard in my CQ zone').getAttribute('aria-pressed')).toBe('false')
    expect(chip('Heard in my ITU zone').getAttribute('aria-pressed')).toBe('false')
    expect(shown()).toHaveLength(SPOTS.length)
  })

  it('each keeps what its own zone heard, says how many it hides, and both together ask both', () => {
    open()
    fireEvent.click(chip('Heard in my CQ zone'))
    expect(shown()).toEqual(['K1BOTH', 'K1CQ', 'K1OLD'])
    fireEvent.click(chip('Heard in my ITU zone'))
    expect(shown()).toEqual(['K1BOTH', 'K1OLD'])
    fireEvent.click(chip('Heard in my CQ zone · 2 hidden'))
    expect(shown()).toEqual(['K1BOTH', 'K1ITU', 'K1OLD'])
    expect(chip('Heard in my ITU zone · 2 hidden')).toBeTruthy()
  })

  it('are kept for the run as the continent filter is, and Clear takes them off', () => {
    open()
    fireEvent.click(chip('Heard in my CQ zone'))
    cleanup()
    open()
    expect(chip('Heard in my CQ zone · 2 hidden').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(chip('Clear'))
    expect(shown()).toHaveLength(SPOTS.length)
    // With no filter on, the bar folds: open it again.
    fireEvent.click(screen.getByRole('button', { name: /^filter/i }))
    expect(chip('Heard in my CQ zone').getAttribute('aria-pressed')).toBe('false')
  })
})
