// @vitest-environment jsdom
//
// MAIL IS THE NETWORKS AREA'S FIRST SCREEN. Networks was a reserved place in the bar, greyed, saying its
// screens come later. Mail ships off, so what is pinned here, on the real bar:
//   · Mail off (the shipped default): the bar is the one every station saw before, Networks greyed in
//     its place with the same words, and pressing it goes nowhere;
//   · Mail on: Networks is an ordinary area of one screen, lit on Mail, one press from anywhere, and
//     its accessible name starts with the word the bar shows.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { ChromeNav, ALL_ON } from './chrome.testkit'
import type { View } from '../features/registry'
import { resetSatellitesArea } from './areas'
import { EN } from '../i18n/en'

const onSelect = vi.fn()
function renderNav(view: View, enabled = ALL_ON) {
  return render(<ChromeNav view={view} mode="chat" enabled={enabled} onSelect={onSelect} tier="FT8" onDigitalMode={vi.fn()} />)
}
const areaLabels = () => [...document.querySelectorAll('.shell-areas > .shell-area')].map((el) => el.textContent)
const networks = () => document.querySelector<HTMLButtonElement>('.shell-area[data-area="networks"]')!
const MAIL_OFF = { ...ALL_ON, mail: false }

beforeEach(() => {
  localStorage.clear()
  resetSatellitesArea()
  onSelect.mockClear()
})
afterEach(cleanup)

describe('Networks in the bar', () => {
  it('Mail off: Networks keeps its greyed place with the words it always had, and goes nowhere', () => {
    renderNav('logbook', MAIL_OFF)
    expect(areaLabels()).toEqual(['Operate', 'Conditions', 'Hunt', 'Log', 'Events', 'Station', 'Networks', 'Settings'])
    expect(networks().classList.contains('reserved')).toBe(true)
    expect(networks().getAttribute('aria-disabled')).toBe('true')
    expect(networks().getAttribute('title')).toBe(EN['frame.networks.soon'])
    // Named by its word alone, as before: nothing in it is on to be named.
    expect(networks().getAttribute('aria-label')).toBeNull()
    fireEvent.click(networks())
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('Mail on: Networks opens Mail in one press, from any screen', () => {
    renderNav('logbook')
    expect(networks().classList.contains('reserved')).toBe(false)
    expect(networks().getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(networks())
    expect(onSelect).toHaveBeenCalledWith('mail')
  })

  it('on Mail, Networks is the lit area, and its name starts with the word the bar shows', () => {
    renderNav('mail')
    expect(networks().getAttribute('aria-current')).toBe('page')
    const name = networks().getAttribute('aria-label') ?? ''
    expect(name.startsWith('Networks')).toBe(true)
    expect(name).toContain(EN['nav.mail.title'])
  })
})
