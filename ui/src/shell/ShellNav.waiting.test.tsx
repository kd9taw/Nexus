// @vitest-environment jsdom
//
// A CONTACT LEFT IN A LOG LINE IS MARKED ON THE WAY BACK TO IT (#737): a dot on the tab of the screen that holds it,
// and, from another area, on the area's button. The words go in the tab's tooltip and spoken name. Nothing is marked
// for the screen on show, an empty line, or a contact a band change set aside.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { ChromeNav, ALL_ON } from './chrome.testkit'
import type { View } from '../features/registry'
import { BLANK_LINE, writeLogDraft, type LogDraft } from '../features/logDraft'
import { resetSatellitesArea } from './areas'
import { TOKENS, css, loadSheets } from '../cssCascade.testkit'

const START = 1_790_001_200 // 14:33 UTC
const line = (over: Partial<LogDraft> = {}): LogDraft => ({ ...BLANK_LINE, call: 'K1ABC', enteredUnix: START, startedUnix: START, bandChangeTick: 4, ...over })
const keep = (key: string, l: LogDraft | null) => act(() => writeLogDraft(key, l))
const nav = (view: View, tick = 4, enabled = ALL_ON, fieldDay: unknown = null) =>
  <ChromeNav view={view} enabled={enabled} onSelect={vi.fn()} onDigitalMode={vi.fn()} now={{ snap: { bandChangeTick: tick, fieldDay } as never }} />
const area = (id: string) => document.querySelector<HTMLElement>(`.shell-area[data-area="${id}"]`)!
const tab = (view: string) => document.querySelector<HTMLElement>(`.shell-section[data-section="${view}"]`)!
/** Every button that carries the dot. */
const dotted = () => [...document.querySelectorAll('.shell-waiting-dot')].map((d) => d.closest<HTMLElement>('button')!).map((b) => b.dataset.area ?? b.dataset.section)

beforeAll(() => {
  loadSheets(['styles.css', 'shell/shell.css'])
  // The accent is each theme's own, which the kit's token table does not hold: named, to be read back.
  TOKENS.set('--accent', 'ACCENT')
  TOKENS.set('--accent-ink', 'ACCENT INK')
})
beforeEach(() => {
  localStorage.clear()
  resetSatellitesArea()
})
afterEach(cleanup)

describe('the dot', () => {
  it('stands on the tab that holds the contact from its own area, and on Operate from another one', () => {
    keep('phone', line())
    const view = render(nav('cw'))
    expect(dotted()).toEqual(['phone'])
    expect(tab('phone').getAttribute('aria-label')).toContain('K1ABC is waiting in Phone: started 14:33 UTC, not logged yet')
    expect(tab('phone').textContent, 'the tab’s word is as it was').toBe('Phone')
    view.rerender(nav('logbook'))
    expect(dotted()).toEqual(['operate'])
    expect(area('operate').querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('K1ABC is waiting in Phone: started 14:33 UTC, not logged yet')
    expect(area('operate').textContent).toBe('Operate')
    view.rerender(nav('phone'))
    expect(dotted(), 'the screen on show needs no dot').toEqual([])
  })

  it('stands on Settings for a radio plugged in during a contest, and not while Settings is open', () => {
    const bar = (view: View, pluggedIn?: string) =>
      <ChromeNav view={view} enabled={ALL_ON} onSelect={vi.fn()} onDigitalMode={vi.fn()} pluggedIn={pluggedIn} now={{ snap: {} as never }} />
    const view = render(bar('cw', 'A radio was plugged in'))
    expect(dotted()).toEqual(['settings'])
    expect(area('settings').querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('A radio was plugged in')
    view.rerender(bar('settings', 'A radio was plugged in'))
    expect(dotted()).toEqual([])
    view.rerender(bar('cw'))
    expect(dotted()).toEqual([])
  })

  it('goes when the contact is logged or cleared', () => {
    keep('cw', line())
    render(nav('phone'))
    expect(dotted()).toEqual(['cw'])
    keep('cw', null)
    expect(dotted()).toEqual([])
  })

  it('marks a contact nobody pressed Start on too, and says no start time', () => {
    keep('cw', line({ startedUnix: null }))
    render(nav('phone'))
    expect(dotted()).toEqual(['cw'])
    expect(tab('cw').getAttribute('aria-label')).toMatch(/K1ABC is waiting in CW, not logged yet$/)
  })

  it('names both when Phone and CW each hold one', () => {
    keep('phone', line())
    keep('cw', line({ call: 'EA8XX', startedUnix: null }))
    render(nav('logbook'))
    const said = area('operate').querySelector('[role="img"]')!.getAttribute('aria-label')!
    expect(said).toContain('K1ABC is waiting in Phone: started 14:33 UTC')
    expect(said).toContain('EA8XX is waiting in CW, not logged yet')
  })

  it('Satellites keeps a contact too: marked in Hunt’s row, on Hunt from elsewhere, and a band change does not end it', () => {
    keep('sats', line({ startedUnix: null }))
    const view = render(nav('needed'))
    expect(dotted()).toEqual(['sats'])
    view.rerender(nav('logbook', 9))
    expect(dotted()).toEqual(['hunt'])
  })

  it('is on no tab for an empty line, whatever else is in it, nor for a section switched off', () => {
    keep('phone', { ...BLANK_LINE, name: 'Ann' })
    const view = render(nav('logbook'))
    expect(dotted()).toEqual([])
    keep('phone', line())
    expect(dotted()).toEqual(['operate'])
    view.rerender(nav('logbook', 4, { ...ALL_ON, phone: false }))
    expect(dotted()).toEqual([])
  })

  it('is on no tab while a contest runs, whose log line drops the contact on the way back', () => {
    keep('phone', line())
    keep('cw', line())
    keep('sats', line())
    const view = render(nav('logbook'))
    expect(dotted()).toEqual(['operate', 'hunt'])
    view.rerender(nav('logbook', 4, ALL_ON, { running: true }))
    expect(dotted()).toEqual([])
    view.rerender(nav('logbook'))
    expect(dotted(), 'the contest is over and nobody went there: the contact still waits').toEqual(['operate', 'hunt'])
  })

  it('takes no room: it is out of the tab’s flow, and the tab holds it', () => {
    keep('phone', line())
    render(nav('cw'))
    const dot = document.querySelector('.shell-waiting-dot')!
    expect(css(dot, 'position')).toBe('absolute')
    expect(css(dot, 'background-color')).toBe('ACCENT')
    expect(css(tab('phone'), 'position')).toBe('relative')
  })
})

describe('a contact a band change set aside is not the one waiting', () => {
  it('set aside on its screen: no dot', () => {
    keep('phone', { ...BLANK_LINE, bandChangeTick: 5, bandCleared: { line: line(), context: { band: '20m', freqMhz: 14.25, mode: 'SSB' } } })
    render(nav('logbook', 5))
    expect(dotted()).toEqual([])
  })

  it('the band changed while the operator was away, so the line will be set aside on the way back: the dot goes', () => {
    keep('phone', line({ bandChangeTick: 4 }))
    const view = render(nav('logbook', 4))
    expect(dotted()).toEqual(['operate'])
    view.rerender(nav('logbook', 5))
    expect(dotted()).toEqual([])
  })
})
