// @vitest-environment jsdom
//
// THE COUNTRIES HIDDEN IN BAND ACTIVITY, ON THE SPOTS BOARD ("Spots too" in the Countries menu; operator,
// 2026-12-30: same list, own switch). Off as it starts, and then the board is what it always was. On, the rule is
// Band Activity's own (`isHiddenByCountry`) asked of the station SPOTTED, and the board's head says how many spots
// it holds back, with the press that shows them.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SpotsPanel, type SpotsPanelProps } from './SpotsPanel'
import { CountryExcludePicker } from './CountryExclude'
import {
  COUNTRY_EXCLUDE_CONTINENTS_KEY,
  COUNTRY_EXCLUDE_ENTITIES_KEY,
  COUNTRY_EXCLUDE_HIDE_NEEDED_KEY,
  COUNTRY_EXCLUDE_KEY,
  COUNTRY_EXCLUDE_PAUSED_KEY,
  COUNTRY_EXCLUDE_SPOTS_KEY,
  useCountryExclude,
} from '../features/countryExclude'
import { HIDDEN_BANDS_KEY } from '../features/myBands'
import { saveWatchlist } from '../watchlist'
import type { NeedAlert, NeedTag, SpotRow } from '../types'
import { t } from '../i18n'

vi.mock('../api', async (real) => ({
  ...(await real<typeof import('../api')>()),
  getDxccEntityContinents: vi.fn(() =>
    Promise.resolve([['Fed. Rep. of Germany', 'EU'], ['France', 'EU'], ['United States', 'NA'], ['Japan', 'AS']]),
  ),
}))

const DL = 'Fed. Rep. of Germany'
const spot = (call: string, entity: string, over: Partial<SpotRow> = {}): SpotRow =>
  ({
    call, entity, zone: 14, state: null, band: '20m', freqMhz: 14.025, mode: 'CW', submode: 'CW', spotter: 'W3LPL',
    corroborators: [], ageSecs: 60, comment: '', licensed: true, spotterLocal: true, ...over,
  }) as SpotRow
const need = (call: string, tags: NeedTag[], band = '20m'): NeedAlert =>
  ({ call, entity: DL, band, zone: 14, tags, priority: 50, headline: '', mode: 'CW', freqMhz: null }) as NeedAlert

const FEED = [spot('DL1ABC', DL), spot('DL2XYZ', DL), spot('F5XYZ', 'France'), spot('W1AW', 'United States', { spotter: 'DL9AAA', spotterEntities: [DL], spotterConts: ['EU'] })]

const board = (over: Partial<SpotsPanelProps> = {}) => (
  <SpotsPanel spots={FEED} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} {...over} />
)
const calls = (root: ParentNode = document) => [...root.querySelectorAll('.sp-row .qrz-link-call')].map((e) => e.textContent).sort()
const note = () => document.querySelector<HTMLButtonElement>('.np-head .hidden-countries-note')
const germany = () => localStorage.setItem(COUNTRY_EXCLUDE_KEY, '["dl"]')
const spotsToo = () => localStorage.setItem(COUNTRY_EXCLUDE_SPOTS_KEY, '1')
const ALL = ['DL1ABC', 'DL2XYZ', 'F5XYZ', 'W1AW']

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(cleanup)

describe('off, as it starts', () => {
  it('a hidden country and a hidden continent leave the board as it was, with no note', async () => {
    germany()
    localStorage.setItem(COUNTRY_EXCLUDE_CONTINENTS_KEY, '["EU"]')
    render(board())
    await act(async () => {})
    expect(calls()).toEqual(ALL)
    expect(note()).toBeNull()
  })
})

describe('on', () => {
  beforeEach(() => {
    germany()
    spotsToo()
  })

  it('a spot of a station in a hidden country goes; one only SPOTTED from there stays', () => {
    render(board())
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
  })

  it('a country picked by name and a whole continent go too', async () => {
    localStorage.setItem(COUNTRY_EXCLUDE_KEY, '[]')
    localStorage.setItem(COUNTRY_EXCLUDE_ENTITIES_KEY, '["France"]')
    const { unmount } = render(board())
    expect(calls()).toEqual(['DL1ABC', 'DL2XYZ', 'W1AW'])
    unmount()
    localStorage.setItem(COUNTRY_EXCLUDE_CONTINENTS_KEY, '["EU"]')
    render(board())
    await waitFor(() => expect(calls()).toEqual(['W1AW']))
  })

  it('my own call stays, portable too', () => {
    render(board({ myCall: 'DL1ABC', spots: [...FEED, spot('DL1ABC/P', DL, { freqMhz: 14.03 })] }))
    expect(calls()).toEqual(['DL1ABC', 'DL1ABC/P', 'F5XYZ', 'W1AW'])
  })

  it('the station selected, and the one the sequencer or the contest is working, stay', () => {
    render(board({ selectedCall: 'DL1ABC', workingCall: 'DL2XYZ', spots: [...FEED, spot('DL7ZZZ', DL)] }))
    expect(calls()).toEqual(ALL)
  })

  it('a spot clicked while shown stays once the others are hidden again, its selection cleared by the band change', () => {
    const { rerender } = render(board())
    fireEvent.click(note()!)
    fireEvent.click(screen.getByText('DL2XYZ').closest('.sp-row')!)
    fireEvent.click(note()!)
    expect(calls()).toEqual(['DL2XYZ', 'F5XYZ', 'W1AW'])
    // Another spot clicked is the one being worked now. The row before goes with the next read of the feed, not with
    // the click: a second press in the same place must find the same row.
    const order = () => [...document.querySelectorAll('.sp-row .qrz-link-call')].map((e) => e.textContent)
    const before = order()
    fireEvent.click(screen.getByText('W1AW').closest('.sp-row')!)
    expect(order()).toEqual(before)
    rerender(board({ spots: FEED.map((s) => ({ ...s, ageSecs: s.ageSecs + 1 })) }))
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
  })

  it('a station whose country is not known stays', () => {
    render(board({ spots: [spot('DL1ABC/MM', ''), spot('DL1ABC', DL)] }))
    expect(calls()).toEqual(['DL1ABC/MM'])
  })

  it('a new one stays, on the band it is new on, unless new ones are hidden too', () => {
    const needAlerts = [need('DL1ABC', ['NewBand']), need('DL2XYZ', ['NewBand'], '40m')]
    const { unmount } = render(board({ needAlerts }))
    expect(calls()).toEqual(['DL1ABC', 'F5XYZ', 'W1AW'])
    unmount()
    localStorage.setItem(COUNTRY_EXCLUDE_HIDE_NEEDED_KEY, '1')
    render(board({ needAlerts }))
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
  })

  it('a lesser need and the watch list do not keep a station, as in Band Activity', () => {
    saveWatchlist([{ id: 'w-dl2xyz', kind: 'call', value: 'DL2XYZ' }])
    render(board({ needAlerts: [need('DL1ABC', ['NewGrid'])] }))
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
  })
})

describe('the board says so', () => {
  beforeEach(() => {
    germany()
    spotsToo()
  })

  it('the head counts them; a press shows them here, another hides them; the list and the switch are untouched', () => {
    render(board())
    expect(note()!.textContent).toBe(t('spots.hiddenCountries.note', { count: 2 }))
    expect(note()!.getAttribute('aria-pressed')).toBe('false')
    expect(note()!.closest('.np-filters')).toBeNull()
    fireEvent.click(note()!)
    expect(calls()).toEqual(ALL)
    expect(note()!.textContent).toBe(t('spots.hiddenCountries.note', { count: 2 }))
    expect(note()!.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(note()!)
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
    expect(localStorage.getItem(COUNTRY_EXCLUDE_KEY)).toBe('["dl"]')
    expect(localStorage.getItem(COUNTRY_EXCLUDE_SPOTS_KEY)).toBe('1')
  })

  it('a board it emptied says why, and never "no spots"', () => {
    render(board({ spots: FEED.slice(0, 2) }))
    expect(document.querySelector('.np-empty')!.textContent).toBe(t('spots.empty.countries'))
    expect(note()).not.toBeNull()
  })

  it('a board emptied by it and by My bands together still has the note', () => {
    localStorage.setItem(HIDDEN_BANDS_KEY, '["20m"]')
    render(board({ spots: FEED.slice(0, 2) }))
    expect(document.querySelector('.np-empty')!.textContent).not.toBe(t('spots.empty'))
    expect(note()).not.toBeNull()
  })
})

describe('with the board’s other filters', () => {
  beforeEach(() => {
    germany()
    spotsToo()
  })

  it('the count is of what the other filters let through: band, mode, continent, worked', () => {
    const spots = [
      spot('DL1ABC', DL),
      spot('DL2XYZ', DL, { band: '40m', freqMhz: 7.025 }),
      spot('DL3AAA', DL, { spotterLocal: false }),
      spot('DL4AAA', DL, { workedAgoSecs: 60, workedTodayUtc: true }),
      spot('DL5AAA', DL, { mode: 'Phone', submode: null }),
      spot('W1AW', 'United States'),
    ]
    render(board({ spots }))
    // 20 m only, CW only; Heard on my continent and Hide worked are on as the board starts.
    const bar = screen.getByRole('group', { name: t('spots.filters.aria') })
    fireEvent.click(within(bar).getByRole('button', { name: '20m' }))
    fireEvent.click(within(bar).getByRole('button', { name: 'Phone' }))
    expect(calls()).toEqual(['W1AW'])
    expect(note()!.textContent).toBe(t('spots.hiddenCountries.note', { count: 1 }))
    // The worked one is in neither count: turning Hide worked off alone would not bring it back.
    expect(within(bar).getByRole('button', { name: t('spots.filter.worked.label') })).toBeTruthy()
    // A band chip's count is of the rows its press shows.
    expect(within(bar).getByRole('button', { name: '40m' }).getAttribute('data-count')).toBe('0')
    fireEvent.click(note()!)
    expect(within(bar).getByRole('button', { name: '40m' }).getAttribute('data-count')).toBe('1')
  })

  it('Clear wipes the board’s own filters and leaves the countries, the note still saying so', () => {
    render(board())
    fireEvent.click(screen.getByRole('button', { name: t('spots.filter.clear.label') }))
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
    expect(note()).not.toBeNull()
  })

  it('paused in the Countries menu, and with every tick cleared, the board shows everything and has no note', () => {
    localStorage.setItem(COUNTRY_EXCLUDE_PAUSED_KEY, '1')
    const { unmount } = render(board())
    expect(calls()).toEqual(ALL)
    expect(note()).toBeNull()
    unmount()
    localStorage.removeItem(COUNTRY_EXCLUDE_PAUSED_KEY)
    localStorage.setItem(COUNTRY_EXCLUDE_KEY, '[]')
    render(board())
    expect(calls()).toEqual(ALL)
    expect(note()).toBeNull()
  })
})

describe('one list, one switch, every window', () => {
  function Menu() {
    const c = useCountryExclude()
    return <CountryExcludePicker keys={c.keys} onToggle={c.toggle} paused={c.paused} onPauseChange={c.setPaused} hideNeeded={c.hideNeeded} onHideNeededChange={c.setHideNeeded} spotsToo={c.spotsToo} onSpotsTooChange={c.setSpotsToo} />
  }

  it('the menu’s switch starts off; ticking it, and a country, moves the board at once', async () => {
    render(<><Menu />{board()}</>)
    const chip = screen.getByRole('button', { name: t('hideCountries.chip.label') })
    fireEvent.keyDown(chip, { key: 'Enter' })
    const sw = await screen.findByRole('menuitemcheckbox', { name: t('hideCountries.spotsToo') })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Germany (DL)' }))
    expect(calls()).toEqual(ALL)
    fireEvent.click(sw)
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Germany (DL)' }))
    expect(calls()).toEqual(ALL)
  })

  it('a change made in another window arrives as it is made', () => {
    germany()
    render(board())
    expect(calls()).toEqual(ALL)
    act(() => {
      spotsToo()
      window.dispatchEvent(new StorageEvent('storage', { key: COUNTRY_EXCLUDE_SPOTS_KEY }))
    })
    expect(calls()).toEqual(['F5XYZ', 'W1AW'])
  })
})
