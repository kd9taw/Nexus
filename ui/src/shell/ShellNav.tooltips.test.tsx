// @vitest-environment jsdom
//
// THE NAVIGATION'S TOOLTIPS OPEN BELOW THE TAB AND NEVER STAND IN THE NEXT ONE'S WAY (#627). The shared tooltip opens
// to the right, which suited the old left rail; in the bar a tab's description flew out over the tab beside it, and
// because the tooltip stayed open while the pointer was on it, moving to that tab landed on the tooltip instead.
// Pinned here on the real bar, for an area of one screen and for a section tab:
//   · the description opens below the tab;
//   · the pointer leaving the tab closes it at once, so the tab beside it (or the row under it) is what it reaches.
// The geometry itself (what is topmost where) is the browser's to see: jsdom lays nothing out.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { ChromeNav, ALL_ON } from './chrome.testkit'
import { resetSatellitesArea } from './areas'

function renderNav() {
  // Mail on: Networks is an area of one screen, so it carries a tooltip (an area with a list does not).
  return render(<ChromeNav view="logbook" mode="chat" enabled={ALL_ON} onSelect={vi.fn()} tier="FT8" onDigitalMode={vi.fn()} />)
}
const tip = () => document.querySelector<HTMLElement>('.ui-tooltip')

// Radix Popper (Tooltip) observes its elements with a ResizeObserver jsdom lacks.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
beforeEach(() => {
  localStorage.clear()
  resetSatellitesArea()
})
afterEach(cleanup)

const TABS: [string, () => HTMLElement][] = [
  ['an area of one screen', () => document.querySelector<HTMLElement>('.shell-area[data-area="networks"]')!],
  ['a section tab', () => document.querySelector<HTMLElement>('.shell-sections .shell-section')!],
]

describe.each(TABS)('the tooltip of %s', (_name, tab) => {
  it('opens below the tab', () => {
    renderNav()
    act(() => tab().focus())
    expect(tip()).not.toBeNull()
    expect(tip()!.getAttribute('data-side')).toBe('bottom')
  })

  it('closes as the pointer leaves the tab, so it never catches the pointer on its way to the next one', () => {
    renderNav()
    act(() => tab().focus())
    expect(tip()).not.toBeNull()
    fireEvent.pointerLeave(tab(), { pointerType: 'mouse' })
    expect(tip()).toBeNull()
  })
})
