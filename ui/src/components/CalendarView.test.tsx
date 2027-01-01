// @vitest-environment jsdom
//
// THE CALENDAR SCREEN AND ITS REMINDER (components/CalendarView, CalendarReminder): what is on now and next, what
// each contest offers, and that a press opens the setup or the builder and nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const at = (day: string, hhmm = '00:00') => Date.parse(`2027-${day}T${hhmm}Z`) / 1000
const api = vi.hoisted(() => ({ calls: [] as string[], ask: [] as [number, number][], answer: null as unknown, fail: false }))
// Every command is counted by name, so "a press starts nothing" is checked against all of them.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(
    Object.entries(actual).map(([k, v]) => [
      k,
      typeof v !== 'function'
        ? v
        : k === 'contestCalendarBetween'
          ? async (from: number, to: number) => {
              api.ask.push([from, to])
              if (api.fail) throw new Error('no answer')
              return api.answer
            }
          : async () => {
              api.calls.push(k)
              return null
            },
    ]),
  )
})

import type { CalendarContest, CalendarRun, CustomContestDef } from '../api'
import { starContest, starredContests } from '../features/calendar'
import { CalendarReminder, __resetCalendarReminderForTests } from './CalendarReminder'
import { CalendarView, type CalendarPick } from './CalendarView'
import { __resetContestSetupAskForTests, useContestSetupAsk } from './ContestSoon'

const contest = (id: string, more: Partial<CalendarContest>): CalendarContest => ({
  id, name: id, short: id, sponsor: 'A club', modes: ['CW'], bands: ['80m', '40m'], url: 'https://www.example.org/rules', logged: false, needsBuild: null, exchange: 'RST and serial', quote: 'The first full weekend of January', read: '2026-12-01', ...more,
})
const run = (id: string, startUnix: number, hours: number, published = false): CalendarRun => ({ id, startUnix, endUnix: startUnix + hours * 3600, published })
const RTTY = contest('rtty', { name: 'RTTY Roundup', short: 'RTTY RU', modes: ['RTTY'], logged: true, exchange: undefined, quote: undefined, read: undefined })
const DX = contest('dx', { name: 'The DX Contest', short: 'DX' })
const WEEKLY = contest('weekly', { name: 'The Weekly Test', short: 'WT' })
const VHF = contest('vhf', { name: 'The VHF Contest', short: 'VHF', modes: ['PH'], bands: ['6m', '2m'] })
const DX_RUN = run('dx', at('01-09', '12:00'), 24, true)
const ANSWER = {
  contests: [RTTY, DX, WEEKLY, VHF],
  runs: [run('rtty', at('01-02', '18:00'), 30), run('weekly', at('01-06', '13:00'), 1), run('weekly', at('01-06', '19:00'), 1), DX_RUN, run('vhf', at('01-16', '19:00'), 33)],
}

let asked: { event: string | null; build: CustomContestDef | null }
function Host() {
  const [event, , build] = useContestSetupAsk()
  asked = { event, build }
  return null
}
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => {})
}
async function open(props: Parameters<typeof CalendarView>[0] = {}) {
  render(
    <>
      <Host />
      <CalendarView {...props} />
    </>,
  )
  await settle()
}
const clock = (day: string, hhmm: string) => vi.setSystemTime(at(day, hhmm) * 1000)
const names = () => [...document.querySelectorAll('.evcal-name b')].map((b) => b.textContent)
const detail = () => within(screen.getByRole('region', { name: 'The picked contest' }))
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const pickRow = (name: string) => fireEvent.click([...document.querySelectorAll('.evcal-name')].find((b) => b.textContent!.includes(name))!)

beforeEach(() => {
  vi.useFakeTimers()
  clock('01-02', '12:00')
  localStorage.clear()
  Object.assign(api, { calls: [], ask: [], answer: ANSWER, fail: false })
})
afterEach(() => {
  cleanup()
  __resetContestSetupAskForTests()
  __resetCalendarReminderForTests()
  vi.useRealTimers()
})

describe('the list', () => {
  it('says what is on now, what starts within a day and the rest by day, UTC first', async () => {
    await open()
    expect([...document.querySelectorAll('.evcal-group h3')].map((h) => h.textContent)).toEqual(['Starting in the next 24 hours', 'Sat, Jan 9', 'Sat, Jan 16'])
    expect(document.querySelector('.evcal-when')!.textContent).toMatch(/^18:00 UTC/)
    cleanup()
    clock('01-03', '00:00')
    await open()
    expect(document.querySelector('.evcal-group h3')!.textContent).toBe('On the air nowwhy the bands are busy: RTTY')
    expect(document.querySelector('.evcal-when')!.textContent).toMatch(/^until Mon, Jan 4 00:00 UTC/)
    expect(screen.getByText('Sun, Jan 3 UTC · 1 on the air now')).toBeTruthy()
  })

  it('leaves the short tests out until their switch is on, one row for a day, and remembers the switch', async () => {
    await open()
    expect(names()).toEqual(['RTTY Roundup', 'The DX Contest', 'The VHF Contest'])
    press('Short tests')
    expect(names()).toEqual(['RTTY Roundup', 'The Weekly Test', 'The DX Contest', 'The VHF Contest'])
    expect(document.querySelectorAll('.evcal-when')[1].textContent).toMatch(/^13:00, 19:00 UTC/)
    cleanup()
    await open()
    expect(names()).toContain('The Weekly Test')
  })

  it('filters by mode, by band, by what Nexus logs and by star, and All opens them again', async () => {
    await open()
    press('CW')
    expect(names()).toEqual(['RTTY Roundup', 'The VHF Contest'])
    press('VHF and up')
    expect(names()).toEqual(['RTTY Roundup'])
    press('All')
    expect(names()).toHaveLength(3)
    press('Nexus logs it')
    expect(names()).toEqual(['RTTY Roundup'])
    press('Nexus logs it')
    press('★ Starred')
    expect(screen.getByText('No contest matches the switches above.')).toBeTruthy()
  })

  it('reaches 60 days, then 60 more, and asks the station alone', async () => {
    await open()
    press('Show 60 more days')
    await settle()
    expect(api.ask).toEqual([
      [at('01-02'), at('01-02') + 60 * 86_400],
      [at('01-02'), at('01-02') + 120 * 86_400],
    ])
    expect(api.calls).toEqual([])
  })

  it('says so when the calendar cannot be read', async () => {
    api.fail = true
    await open()
    expect(screen.getByText('The calendar could not be read.')).toBeTruthy()
  })
})

describe('the month', () => {
  it('draws each contest over the days it runs, turns, and is remembered', async () => {
    await open()
    press('Month')
    await settle()
    expect(api.ask[api.ask.length - 1]).toEqual([Date.UTC(2026, 11, 28) / 1000, at('02-01')])
    const bar = screen.getByRole('button', { name: 'The DX Contest' })
    expect(bar.style.gridColumn).toBe('6 / 8')
    fireEvent.click(bar)
    expect(detail().getByRole('heading', { name: 'The DX Contest' })).toBeTruthy()
    press('Next month')
    await settle()
    expect(screen.getByText('February 2027 UTC')).toBeTruthy()
    expect(api.ask[api.ask.length - 1]).toEqual([at('02-01'), at('03-01')])
    cleanup()
    await open()
    expect(screen.getByText('January 2027 UTC')).toBeTruthy()
  })
})

describe('the picked contest', () => {
  it('one Nexus logs: both clocks, and Set up… asks for its setup and starts nothing', async () => {
    await open()
    expect(detail().getByRole('heading', { name: 'RTTY Roundup' })).toBeTruthy()
    expect(detail().getByText('Starts in 6 hr')).toBeTruthy()
    expect(detail().getByText(/^Sat, Jan 2 18:00 UTC · /)).toBeTruthy()
    expect(detail().getByText(/Worked out in Nexus from the same contest rules it logs by\./)).toBeTruthy()
    fireEvent.click(detail().getByRole('button', { name: 'Set up RTTY Roundup…' }))
    expect(asked).toEqual({ event: 'rtty', build: null })
    expect(api.calls).toEqual([])
  })

  it('one it does not: its exchange, the sponsor’s sentence, and the builder on its name, date and modes', async () => {
    await open()
    pickRow('The DX Contest')
    expect(detail().getByText('No rules in Nexus')).toBeTruthy()
    expect(detail().queryByRole('button', { name: /^Set up/ })).toBeNull()
    expect(detail().getByText('RST and serial')).toBeTruthy()
    expect(document.querySelector('.evcal-from')!.textContent).toBe(
      'Where the date comes from. The sponsor names this date. Its rule: The first full weekend of January (rules read Dec 1, 2026). No outside calendar is read, and no internet is needed.',
    )
    expect(detail().getByRole('link').getAttribute('href')).toBe('https://www.example.org/rules')
    fireEvent.click(detail().getByRole('button', { name: 'Build your own…' }))
    expect(asked.event).toBeNull()
    expect(asked.build).toMatchObject({ name: 'The DX Contest', modes: ['CW'], exchange: [], window: { kind: 'once', start_utc: '2027-01-09T12:00Z', duration_hours: 24 } })
    expect(api.calls).toEqual([])
  })

  it('rules read long ago: it says to look at the sponsor’s page first', async () => {
    api.answer = { ...ANSWER, contests: [{ ...DX, read: '2025-10-01' }] }
    await open()
    expect(detail().getByText(/look at the sponsor’s page first/)).toBeTruthy()
  })

  it('a contest this Nexus is too old for says so in place of the button', async () => {
    api.answer = { ...ANSWER, contests: [{ ...RTTY, needsBuild: '9.9.9' }] }
    await open()
    expect(screen.queryByRole('button', { name: /^Set up/ })).toBeNull()
    expect(detail().getByText(/9\.9\.9/)).toBeTruthy()
  })

  it('the reminder box stars it, and the list shows the star', async () => {
    await open()
    fireEvent.click(detail().getByRole('checkbox'))
    expect([...starredContests()]).toEqual(['rtty'])
    expect(names()[0]).toBe('★ RTTY Roundup')
  })
})

describe('the reminder', () => {
  const opened = vi.fn<(at: CalendarPick) => void>()
  const chip = () => document.querySelector('.evcal-chip')
  const show = async () => {
    opened.mockClear()
    render(<CalendarReminder box="topbar-opchip" empty={<i data-testid="empty" />} onOpen={opened} />)
    await settle()
  }

  it('nothing starred: nothing drawn and nothing asked', async () => {
    clock('01-02', '17:30')
    await show()
    expect(chip()).toBeNull()
    expect(screen.getByTestId('empty')).toBeTruthy()
    expect(api.ask).toEqual([])
  })

  it('a starred one: a line in the hour before, which opens the calendar on it, and one at the start', async () => {
    starContest('rtty', true)
    clock('01-02', '16:59')
    await show()
    expect(chip()).toBeNull()
    await act(async () => vi.advanceTimersByTime(3 * 60_000))
    expect(chip()!.querySelector('b')!.textContent).toBe('58 min')
    expect(chip()!.querySelector('.evcal-chip-name')!.textContent).toBe('RTTY Roundup')
    // What a screen reader is told does not count down, or it would be read out every minute.
    expect(chip()!.querySelector('.sr-only')!.textContent).toMatch(/^RTTY Roundup starts at 18:00 UTC/)
    fireEvent.click(screen.getByTitle(/^RTTY Roundup starts at 18:00 UTC.* Open the contest calendar$/))
    expect(opened).toHaveBeenCalledWith({ contest: RTTY, run: ANSWER.runs[0] })
    press('Put this reminder away')
    expect(chip()).toBeNull()
    await act(async () => vi.advanceTimersByTime(58 * 60_000))
    expect(chip()!.querySelector('b')!.textContent).toBe('now')
    expect(chip()!.querySelector('.sr-only')!.textContent).toBe('RTTY Roundup is on now')
    await act(async () => vi.advanceTimersByTime(16 * 60_000))
    expect(chip()).toBeNull()
  })

  it('after the computer slept, it is there as soon as the clock says so', async () => {
    starContest('rtty', true)
    clock('01-02', '05:00')
    api.answer = { ...ANSWER, runs: [] }
    await show()
    expect(chip()).toBeNull()
    // Twelve hours asleep: the clock went on, the page's timers stood still.
    api.answer = ANSWER
    clock('01-02', '17:20')
    await act(async () => vi.advanceTimersByTimeAsync(15_000))
    expect(chip()!.querySelector('b')!.textContent).toBe('40 min')
    // Awake, the station is asked once an hour and not at every look at the clock.
    const before = api.ask.length
    await act(async () => vi.advanceTimersByTimeAsync(2 * 3_600_000))
    expect(api.ask.length - before).toBe(2)
  })

  it('two starred contests with one start: one line names both, and one × puts both away', async () => {
    api.answer = { ...ANSWER, runs: [run('rtty', at('01-02', '18:00'), 30), run('vhf', at('01-02', '18:00'), 6), run('dx', at('01-02', '18:30'), 24)] }
    for (const id of ['rtty', 'dx', 'vhf']) starContest(id, true)
    clock('01-02', '17:10')
    await show()
    expect(document.querySelectorAll('.evcal-chip')).toHaveLength(1)
    expect(chip()!.querySelector('.evcal-chip-name')!.textContent).toBe('RTTY Roundup · The VHF Contest')
    expect(chip()!.querySelector('.sr-only')!.textContent).toMatch(/^RTTY Roundup · The VHF Contest starts at 18:00 UTC/)
    press('Put this reminder away')
    expect(chip()).toBeNull()
    // The one of half an hour later has its own line, in its own hour.
    await act(async () => vi.advanceTimersByTime(25 * 60_000))
    expect(chip()!.querySelector('.evcal-chip-name')!.textContent).toBe('The DX Contest')
    // And at their start both are told once more.
    await act(async () => vi.advanceTimersByTime(25 * 60_000))
    expect(chip()!.querySelector('.sr-only')!.textContent).toBe('RTTY Roundup · The VHF Contest is on now')
  })

  it('un-starred, it goes', async () => {
    starContest('rtty', true)
    clock('01-02', '17:30')
    await show()
    expect(chip()).not.toBeNull()
    act(() => starContest('rtty', false))
    expect(chip()).toBeNull()
  })
})
