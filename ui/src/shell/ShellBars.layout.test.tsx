// @vitest-environment jsdom
//
// THE LAYOUT SWITCH IN THE GLOBAL BAR (shell/LayoutSwitch): the bar's last thing on every screen and at every fit
// level, its icon alone where the bar is tight, one press to Simple and one back, and REFUSED ON THE AIR with the
// reason. jsdom lays nothing out, so the fit level is handed to the bar; that it is on screen at every size and in
// nine languages is real Chrome's to hold (scripts/browser-probe --desktop shell).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'

vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (a: () => Promise<unknown>) => a()) }))
const fit = vi.hoisted(() => ({ level: 0 }))
vi.mock('./useBarFit', async (actual) => {
  const real = await actual<typeof import('./useBarFit')>()
  return { ...real, useBarFit: (_bar: unknown, _words: string, max: number = real.FIT_MAX) => (max === real.FIT_MAX ? fit.level : 0) }
})

import { ChromeBars } from './chrome.testkit'
import { EN } from '../i18n'
import { pushToast } from '../toast'
import { LAYOUT_KEY, __resetLayoutForTests, currentLayout } from '../features/layout'
import { __resetPlaceLocksForTests, setRadioOnAir } from '../features/widgets/boardLocks'

beforeEach(() => {
  fit.level = 0
  localStorage.clear()
  __resetLayoutForTests()
  __resetPlaceLocksForTests()
  vi.mocked(pushToast).mockClear()
})
afterEach(cleanup)

function bar(view: 'cw' | 'operate' | 'logbook' | 'settings' = 'cw') {
  const r = render(<ChromeBars view={view} />)
  const header = r.container.querySelector('header.shell-bar') as HTMLElement
  return { ...r, header, sw: () => [...header.querySelectorAll<HTMLButtonElement>('.shell-layout')] }
}
const LEVELS = [0, 1, 2, 3, 4, 5, 6]

describe('the layout switch in the global bar', () => {
  it.each(LEVELS)('fit level %i: exactly one, the bar’s own last child, with the same name; its word gives way to the icon from level 2', (level) => {
    fit.level = level
    const { header, sw } = bar()
    expect(sw()).toHaveLength(1)
    const b = sw()[0]
    expect(b.parentElement).toBe(header)
    expect(header.lastElementChild).toBe(b)
    expect(b.getAttribute('aria-label')).toBe(EN['layout.switch.aria'])
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.querySelector('.nb-k')?.textContent ?? null).toBe(level < 2 ? EN['layout.simple'] : null)
    expect(b.classList.contains('shell-layout-compact')).toBe(level >= 2)
  })

  it('BELOW THE LAPTOP WIDTH CLASS (xs, sm) IT IS NOT IN THE BAR AT ALL, at any fit level; from md it is', () => {
    // The operator's ruling: on a narrow window the bar wraps, and a switch on its second line made the bar taller in
    // both layouts. It stays in Settings ▸ Appearance ▸ Workspace and in the first-run wizard.
    const html = document.documentElement
    try {
      for (const [vp, drawn] of [['xs', 0], ['sm', 0], ['md', 1], ['lg', 1], ['xl', 1], ['xxl', 1], ['xxxl', 1]] as const) {
        for (const level of LEVELS) {
          html.setAttribute('data-viewport', vp)
          fit.level = level
          const { header, sw } = bar()
          expect(sw(), `${vp} fit ${level}`).toHaveLength(drawn)
          // Nothing stands in for it: the bar's last child is the clock again, as before there was a switch.
          if (!drawn) expect(header.lastElementChild?.classList.contains('utc-clock'), `${vp} fit ${level}: the bar's last child`).toBe(true)
          cleanup()
        }
      }
    } finally {
      html.removeAttribute('data-viewport')
    }
  })

  it.each(['cw', 'operate', 'logbook', 'settings'] as const)('on the %s screen too: it is the bar’s, not a cockpit’s', (view) => {
    expect(bar(view).sw()).toHaveLength(1)
  })

  it('one press is Simple, the next is Full again: pressed, the tooltip and the one stored key follow', () => {
    const { sw } = bar()
    const b = sw()[0]
    expect(b.getAttribute('aria-pressed')).toBe('false')
    expect(b.title).toBe(EN['layout.switch.toSimple.title'])
    fireEvent.click(b)
    expect(currentLayout()).toBe('simple')
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('simple')
    expect(sw()[0].getAttribute('aria-pressed')).toBe('true')
    expect(sw()[0].title).toBe(EN['layout.switch.toFull.title'])
    fireEvent.click(sw()[0])
    expect(currentLayout()).toBe('full')
    expect(pushToast).not.toHaveBeenCalled()
  })

  it('⛔ ON THE AIR the press changes nothing and says why; the control says so before it is pressed and stays reachable', () => {
    const { sw } = bar()
    act(() => setRadioOnAir(true))
    const b = sw()[0]
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(b.disabled, 'a disabled button cannot be focused to read the reason').toBe(false)
    expect(b.title).toBe(EN['layout.lock.air'])
    fireEvent.click(b)
    expect(currentLayout()).toBe('full')
    expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()
    expect(vi.mocked(pushToast).mock.calls).toEqual([[EN['layout.lock.air'], 'info']])
    // The transmission ends: the same control switches.
    act(() => setRadioOnAir(false))
    expect(sw()[0].getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(sw()[0])
    expect(currentLayout()).toBe('simple')
  })

  it('⛔ a press offered before the transmission began is refused once it has (the lock is read at the press)', () => {
    const { sw } = bar()
    const b = sw()[0]
    // No re-render between the transmission starting and the press.
    setRadioOnAir(true)
    fireEvent.click(b)
    expect(currentLayout()).toBe('full')
    expect(vi.mocked(pushToast).mock.calls).toEqual([[EN['layout.lock.air'], 'info']])
  })

  it('it is not a transmit control: no stop, key or tune name, and no stop-control mark', () => {
    const b = bar().sw()[0]
    expect(b.hasAttribute('data-stop-control')).toBe(false)
    expect(b.getAttribute('aria-label')).not.toMatch(/tx|stop|tune|ptt|send/i)
  })
})
