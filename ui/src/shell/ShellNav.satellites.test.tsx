// @vitest-environment jsdom
//
// SATELLITES TAKES ITS OWN PLACE IN THE BAR ONCE A SATELLITE IS STARRED (the operator's pick of the
// Conditions v2 design: "its own top section, shown once a satellite is set up").
//
// What is pinned here, on the real bar and row:
//   · a station with nothing starred sees the bar it always saw, and Satellites in Hunt's row: the
//     screen that sets it up is never hidden;
//   · the first star puts Satellites in the bar after Hunt, at once, in a window already open;
//   · as its own area it is one press from every screen, it is the lit area on its own screen, and Hunt
//     lists the other three;
//   · switched off in Features, it is not drawn at all, as before.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { ChromeNav, ALL_ON } from './chrome.testkit'
import type { View } from '../features/registry'
import { toggleSatChasing } from '../features/satChase'
import { resetSatellitesArea } from './areas'

const onSelect = vi.fn()
function renderNav(view: View, enabled = ALL_ON) {
  return render(<ChromeNav view={view} mode="chat" enabled={enabled} onSelect={onSelect} tier="FT8" onDigitalMode={vi.fn()} />)
}
const areaLabels = () => [...document.querySelectorAll('.shell-areas > .shell-area')].map((el) => el.textContent)
const sectionLabels = () => [...document.querySelectorAll('.shell-sections > [data-section]')].map((el) => el.textContent)
const litArea = () => document.querySelector('.shell-areas > .shell-area[aria-current="page"]')?.textContent

beforeEach(() => {
  localStorage.clear()
  resetSatellitesArea()
  onSelect.mockClear()
})
afterEach(cleanup)

describe('Satellites in the bar', () => {
  it('nothing starred: the shipped eight areas, and Satellites is in Hunt’s row', () => {
    renderNav('sats')
    expect(areaLabels()).toEqual(['Operate', 'Conditions', 'Hunt', 'Log', 'Events', 'Station', 'Networks', 'Settings'])
    expect(litArea()).toBe('Hunt')
    expect(sectionLabels()).toEqual(['Needed', 'Spots', 'DXped', 'Satellites'])
  })

  it('the first star, in a window already open, puts it in the bar after Hunt and lights it', () => {
    renderNav('sats')
    act(() => {
      toggleSatChasing('RS-44')
    })
    expect(areaLabels()).toEqual(['Operate', 'Conditions', 'Hunt', 'Satellites', 'Log', 'Events', 'Station', 'Networks', 'Settings'])
    expect(litArea()).toBe('Satellites')
    // An area of one screen lists nothing in the row: its button in the bar is the screen.
    expect(sectionLabels()).toEqual([])
    // It keeps the name its section button had, so it reads the same to a screen reader.
    expect(screen.getByRole('button', { name: /^Satellites — / }).getAttribute('data-area')).toBe('satellites')
  })

  it('a window that opens with a satellite starred has it from the first draw, one press from any screen', () => {
    toggleSatChasing('ISS')
    resetSatellitesArea()
    renderNav('logbook')
    expect(areaLabels()).toContain('Satellites')
    fireEvent.click(document.querySelector('.shell-area[data-area="satellites"]')!)
    expect(onSelect).toHaveBeenCalledWith('sats')
  })

  it('Hunt then lists the other three, and opens where it was left', () => {
    toggleSatChasing('ISS')
    resetSatellitesArea()
    renderNav('spots')
    expect(litArea()).toBe('Hunt')
    expect(sectionLabels()).toEqual(['Needed', 'Spots', 'DXped'])
  })

  it('the stars the screen set by itself on first open leave it under Hunt', () => {
    renderNav('sats')
    // As the seed leaves it: its stars, and its record of them.
    localStorage.setItem('nexus.sats.seeded', JSON.stringify({ at: 1, names: ['RS-44'] }))
    act(() => {
      toggleSatChasing('RS-44', 44909, 'seed')
    })
    expect(areaLabels()).not.toContain('Satellites')
    expect(sectionLabels()).toEqual(['Needed', 'Spots', 'DXped', 'Satellites'])
  })

  it('clearing the last star leaves the bar as it is while the window is open', () => {
    toggleSatChasing('ISS')
    resetSatellitesArea()
    renderNav('sats')
    act(() => {
      toggleSatChasing('ISS')
    })
    expect(areaLabels()).toContain('Satellites')
    expect(litArea()).toBe('Satellites')
  })

  it('switched off in Features it is not drawn, starred or not', () => {
    toggleSatChasing('ISS')
    resetSatellitesArea()
    renderNav('logbook', { ...ALL_ON, sats: false })
    expect(areaLabels()).not.toContain('Satellites')
  })
})
