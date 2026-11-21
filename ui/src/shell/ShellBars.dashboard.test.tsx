// @vitest-environment jsdom
//
// THE DASHBOARD SWITCH NEVER LEAVES THE BAR. It was the last of the NOW chips and folded behind the
// "Now" button with them on a full bar; the dashboard is a critical feature, so the switch is now the
// bar's own: in the line at every fit level, as its icon alone where the chips fold, with the same
// name, tooltip and press. jsdom lays nothing out, so the fit level is handed to the bar here; that the
// switch is on screen and on top at every size and language is real Chrome's to hold
// (scripts/browser-probe --desktop shell).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { ChromeBars } from './chrome.testkit'
import { EN } from '../i18n'

const fit = vi.hoisted(() => ({ level: 0 }))
vi.mock('./useBarFit', async (actual) => {
  const real = await actual<typeof import('./useBarFit')>()
  // The global bar asks for its six levels; the second row is left at rest.
  return { ...real, useBarFit: (_bar: unknown, _words: string, max: number = real.FIT_MAX) => (max === real.FIT_MAX ? fit.level : 0) }
})

beforeEach(() => {
  fit.level = 0
})
afterEach(cleanup)

function bar(on = false) {
  const onToggle = vi.fn()
  const r = render(<ChromeBars view="cw" now={{ rail: { on, onToggle } }} />)
  const header = r.container.querySelector('header.shell-bar') as HTMLElement
  return { ...r, header, onToggle, dash: () => [...header.querySelectorAll<HTMLButtonElement>('.nb-rail')] }
}
const LEVELS = [0, 1, 2, 3, 4, 5, 6]

describe('the Dashboard switch in the global bar', () => {
  it.each(LEVELS)('fit level %i: exactly one, a child of the bar itself between the NOW chips and the mode badge, never among the chips', (level) => {
    fit.level = level
    const { header, dash } = bar()
    expect(dash()).toHaveLength(1)
    const b = dash()[0]
    expect(b.parentElement).toBe(header)
    expect(b.previousElementSibling!.classList.contains('shell-now')).toBe(true)
    expect(b.nextElementSibling!.classList.contains('mode-current')).toBe(true)
    expect(header.querySelector('.shell-now .nb-rail')).toBeNull()
    // The same name at every level, with the word drawn or not.
    expect(b.getAttribute('aria-label')).toBe(EN['dashRail.title'])
    expect(b.title).toBe(EN['nowbar.rail.off.title'])
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.querySelector('.nb-k')?.textContent ?? null, 'the word').toBe(level < 2 ? EN['dashRail.title'] : null)
    expect(b.classList.contains('nb-rail-compact')).toBe(level >= 2)
  })

  it.each(LEVELS)('fit level %i: the press is the toggle, once, and pressed follows the rail', (level) => {
    fit.level = level
    const off = bar(false)
    expect(off.dash()[0].getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(off.dash()[0])
    expect(off.onToggle).toHaveBeenCalledTimes(1)
    cleanup()
    const on = bar(true)
    expect(on.dash()[0].getAttribute('aria-pressed')).toBe('true')
    expect(on.dash()[0].title).toBe(EN['nowbar.rail.on.title'])
  })

  it.each([2, 3, 4, 5, 6])('fit level %i: the Now panel holds the folded chips and no Dashboard switch', (level) => {
    fit.level = level
    const { header, dash } = bar()
    fireEvent.click(header.querySelector('.shell-now-btn')!)
    const panel = header.querySelector('.shell-now-panel')!
    expect(panel).not.toBeNull()
    expect(panel.querySelector('.nb-rail')).toBeNull()
    expect(dash()).toHaveLength(1)
  })

  it('is drawn only where App hands the switch over (beside a cockpit, in a window that can show the rail)', () => {
    const { container } = render(<ChromeBars view="cw" />)
    expect(container.querySelector('.nb-rail')).toBeNull()
  })
})
