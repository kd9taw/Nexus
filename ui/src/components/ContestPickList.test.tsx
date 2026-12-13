// @vitest-environment jsdom
//
// The contest pick list (ContestPickList): the search box, the groups, the picked row, the keyboard,
// the line for a search nothing matches, and the row actions a host may hang on the operator's own.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { ContestPickList } from './ContestPickList'
import { contestEntries } from '../features/contestTable'
import { setCustomContests } from '../features/customContests'
import type { ContestWindow, CustomContest } from '../api'

const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const NOW = Date.UTC(2026, 9, 21, 12) / 1000 // Wednesday 2026-10-21 1200Z
const DAY = 86_400
const WINDOWS: ContestWindow[] = [
  { id: 'ilqp', startUnix: NOW + 3 * DAY, endUnix: NOW + 4 * DAY },
  { id: 'arrlrtty', startUnix: NOW - 3600, endUnix: NOW + DAY },
  { id: 'cqww_cw', startUnix: NOW + 38 * DAY, endUnix: NOW + 40 * DAY },
]
const own = (id: string, name: string): CustomContest =>
  ({ def: { id, name, short: '' }, enteredSlots: [], sentSettings: [], exchangeLocked: false }) as unknown as CustomContest
const MINE = [own('custom_club_sprint', 'Club Sprint'), own('custom_tuesday', 'Tuesday Night Net')]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW * 1000)
  setCustomContests(MINE)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setCustomContests([])
})

const box = () => screen.getByRole('textbox', { name: 'Search contests' }) as HTMLInputElement
const rows = () => screen.getAllByRole('radio')
const names = () => rows().map((r) => r.querySelector('.contest-setup-pick-name')!.textContent)
const type = (text: string) => fireEvent.change(box(), { target: { value: text } })

function mount(props: Partial<Parameters<typeof ContestPickList>[0]> = {}) {
  const onPick = vi.fn()
  render(<ContestPickList value="ilqp" onPick={onPick} windows={WINDOWS} {...props} />)
  return onPick
}

describe('the groups', () => {
  it('this week first, then later, then the operator\'s own, each a named radio group', () => {
    mount()
    const soon = screen.getByRole('radiogroup', { name: 'Running now or this week' })
    expect(within(soon).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'ARRL RTTY RoundupRunning now, until Oct 22 12:00 UTC · 12:00 local',
      'Illinois QSO PartyOct 24 12:00 UTC · 12:00 local to Oct 25 12:00 UTC · 12:00 local',
    ])
    const later = screen.getByRole('radiogroup', { name: 'Later' })
    expect(within(later).getAllByRole('radio')).toHaveLength(contestEntries().length - 2)
    const yours = screen.getByRole('radiogroup', { name: 'Your contests' })
    expect(within(yours).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Club Sprint', 'Tuesday Night Net'])
    // One search box, before every group.
    expect(box().compareDocumentPosition(soon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a group with nothing in it is not drawn', () => {
    setCustomContests([])
    mount({ windows: [] })
    expect(screen.queryByRole('radiogroup', { name: 'Running now or this week' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Your contests' })).toBeNull()
    expect(within(screen.getByRole('radiogroup', { name: 'Later' })).getAllByRole('radio')).toHaveLength(contestEntries().length)
  })

  it('leaves out the contests a host excludes', () => {
    mount({ exclude: ['arrlfd', 'wfd'] })
    expect(names()).not.toContain('ARRL Field Day')
    expect(names()).not.toContain('Winter Field Day')
    expect(rows()).toHaveLength(contestEntries().length - 2 + MINE.length)
  })

  it('marks the picked contest, and only it', () => {
    mount({ value: 'custom_tuesday' })
    const on = rows().filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(on.map((r) => r.textContent)).toEqual(['Tuesday Night Net'])
    expect(on[0].className).toContain('sel')
    expect(rows().filter((r) => r.getAttribute('aria-checked') === 'false')).toHaveLength(rows().length - 1)
  })

  it('a click picks the row', () => {
    const onPick = mount()
    fireEvent.click(screen.getByRole('radio', { name: /^CQ World-Wide DX Contest \(CW\)/ }))
    fireEvent.click(screen.getByRole('radio', { name: 'Club Sprint' }))
    expect(onPick.mock.calls).toEqual([['cqww_cw'], ['custom_club_sprint']])
  })
})

describe('search', () => {
  it('narrows the rows inside their groups', () => {
    mount()
    type('qso party')
    expect(names()).toContain('Illinois QSO Party')
    expect(rows().every((r) => /QSO Party/.test(r.textContent!))).toBe(true)
    expect(screen.queryByRole('radiogroup', { name: 'Your contests' })).toBeNull()
    type('sprint')
    expect(within(screen.getByRole('radiogroup', { name: 'Your contests' })).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Club Sprint',
    ])
    // Cleared: everything is back.
    type('')
    expect(rows()).toHaveLength(contestEntries().length + MINE.length)
  })

  it('a search nothing matches says so and offers what the host gives; one letter shorter matches', () => {
    mount({ empty: <button type="button">Build your own…</button> })
    type('illinoisx')
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    const none = screen.getByRole('status')
    expect(none.textContent).toContain('No contest matches "illinoisx".')
    expect(none.textContent).toContain('A contest that is not in the list can be built as your own.')
    expect(within(none).getByRole('button', { name: 'Build your own…' })).toBeTruthy()
    type('illinois')
    expect(screen.queryByRole('status')).toBeNull()
    expect(names()).toEqual(['Illinois QSO Party'])
  })

  it('nothing typed never shows the no-match line, even with nothing to list', () => {
    setCustomContests([])
    mount({ exclude: contestEntries().map((c) => c.id) })
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('the keyboard', () => {
  const key = (el: Element, k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(el, { key: k, ...init })

  it('arrows walk from the box through the rows and back; Home and End jump', () => {
    mount()
    box().focus()
    key(box(), 'ArrowDown')
    expect(document.activeElement).toBe(rows()[0])
    key(rows()[0], 'ArrowDown')
    expect(document.activeElement).toBe(rows()[1])
    key(rows()[1], 'End')
    const last = () => rows()[rows().length - 1]
    expect(document.activeElement).toBe(last())
    // The last row is the end: ArrowDown stays.
    key(last(), 'ArrowDown')
    expect(document.activeElement).toBe(last())
    key(last(), 'Home')
    expect(document.activeElement).toBe(rows()[0])
    key(rows()[0], 'ArrowUp')
    expect(document.activeElement).toBe(box())
  })

  it('Enter in the box takes the first match; with nothing typed it takes nothing', () => {
    const onPick = mount()
    key(box(), 'Enter')
    expect(onPick).not.toHaveBeenCalled()
    type('qso party')
    const first = rows()[0].querySelector('.contest-setup-pick-name')!.textContent
    key(box(), 'Enter')
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(contestEntries().find((c) => c.id === onPick.mock.calls[0][0])!.name).toBe(first)
    // A search nothing matches takes nothing.
    type('illinoisx')
    key(box(), 'Enter')
    expect(onPick).toHaveBeenCalledTimes(1)
  })

  it('a letter typed on a row goes to the box; a shortcut does not', () => {
    mount()
    rows()[3].focus()
    key(rows()[3], 'c', { ctrlKey: true })
    expect(box().value).toBe('')
    expect(document.activeElement).toBe(rows()[3])
    key(rows()[3], 'i')
    expect(box().value).toBe('i')
    expect(document.activeElement).toBe(box())
    // Space and Enter stay the row's own (they press it).
    rows()[0].focus()
    key(rows()[0], ' ')
    key(rows()[0], 'Enter')
    expect(box().value).toBe('i')
  })

  it('rows are Tab stops unless the host asks for roving', () => {
    mount()
    expect(rows().every((r) => r.tabIndex === 0)).toBe(true)
    cleanup()
    mount({ roving: true })
    // Roving: the list is one stop, the picked row.
    expect(rows().filter((r) => r.tabIndex === 0).map((r) => r.getAttribute('aria-checked'))).toEqual(['true'])
    expect(rows().filter((r) => r.tabIndex !== 0).every((r) => r.tabIndex === -1)).toBe(true)
    // Arrows still reach them.
    key(box(), 'ArrowDown')
    expect(document.activeElement).toBe(rows()[0])
  })
})

describe('what a host hangs on it', () => {
  it('row actions are drawn beside each of the operator\'s own contests, only when given', () => {
    mount()
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull()
    expect(document.querySelector('.cc-pick-row')).toBeNull()
    cleanup()
    mount({ rowActions: (c) => <button type="button">{`Edit ${c.def.name}`}</button> })
    expect(screen.getAllByRole('button', { name: /^Edit / }).map((b) => b.textContent)).toEqual(['Edit Club Sprint', 'Edit Tuesday Night Net'])
    // Beside the row, never inside it: a button in a radio would be pressed with it.
    for (const b of screen.getAllByRole('button', { name: /^Edit / })) {
      expect(b.closest('[role=radio]')).toBeNull()
      expect(b.closest('.cc-pick-row')!.querySelector('[role=radio]')).toBeTruthy()
    }
  })

  it('what a host adds under its own contests keeps that group drawn, empty or searched away', () => {
    setCustomContests([])
    mount({ yoursExtra: <button type="button">Import…</button> })
    const yours = screen.getByRole('radiogroup', { name: 'Your contests' })
    expect(within(yours).getByRole('button', { name: 'Import…' })).toBeTruthy()
    type('illinoisx')
    expect(within(screen.getByRole('radiogroup', { name: 'Your contests' })).getByRole('button', { name: 'Import…' })).toBeTruthy()
  })
})
