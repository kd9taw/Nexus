// @vitest-environment jsdom
//
// The Call Roster under the country exclusion. Same rules as Band Activity — they share one
// predicate precisely so the two panes cannot drift on what "protected" means — plus the
// roster's own honesty requirement: its row count must state what is SHOWN.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { OperateRoster } from './OperateRoster'
import { COUNTRY_EXCLUDE_CONTINENTS_KEY, COUNTRY_EXCLUDE_KEY } from '../features/countryExclude'
import type { NeedAlert, NeedTag, Station } from '../types'

vi.mock('../api', () => ({
  openQrzPage: vi.fn(),
  getDeclination: vi.fn().mockResolvedValue(0),
  getDxccEntityContinents: vi.fn(() => Promise.resolve([['Fed. Rep. of Germany', 'EU'], ['France', 'EU'], ['Japan', 'AS']])),
}))

const station = (over: Partial<Station> = {}): Station => ({
  call: 'W1AW',
  grid: 'FN31',
  snr: -10,
  lastHeardSlot: 100,
  heardCount: 1,
  presence: 'active',
  worked: false,
  ...over,
})

const dl = (over: Partial<Station> = {}) =>
  station({ call: 'DL1ABC', grid: 'JO31', country: 'Fed. Rep. of Germany', ...over })

const fr = (over: Partial<Station> = {}) =>
  station({ call: 'F5XYZ', grid: 'JN18', country: 'France', ...over })

/** A need alert on THIS roster's band and mode class, so `alertsForSurface` passes it
 *  through and the row's fate is decided by the country filter alone. */
const alert = (call: string, tags: NeedTag[]): NeedAlert => ({
  call,
  entity: 'Fed. Rep. of Germany',
  band: '20m',
  zone: 14,
  tags,
  priority: 50,
  headline: `${call} needed`,
  mode: 'FT8',
  freqMhz: 14.074,
})

function mount(props: Partial<React.ComponentProps<typeof OperateRoster>> = {}) {
  return render(
    <OperateRoster
      stations={[dl(), fr()]}
      myGrid="EN61"
      currentSlot={100}
      needByCall={new Map()}
      selectedCall={null}
      onSelect={() => {}}
      onCall={() => {}}
      {...props}
    />,
  )
}

const rowCalls = () =>
  screen
    .queryAllByRole('row')
    .map((r) => r.getAttribute('aria-label') ?? '')
    .filter(Boolean)

const showsCall = (call: string) => rowCalls().some((l) => l.startsWith(call))

const excludeGermany = () => localStorage.setItem(COUNTRY_EXCLUDE_KEY, '["dl"]')

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('an excluded country leaves the roster', () => {
  it('lists both stations when nothing is excluded', () => {
    mount()
    expect(showsCall('DL1ABC')).toBe(true)
    expect(showsCall('F5XYZ')).toBe(true)
  })

  it('drops the excluded entity and keeps everyone else', () => {
    excludeGermany()
    mount()
    expect(showsCall('DL1ABC')).toBe(false)
    expect(showsCall('F5XYZ')).toBe(true)
  })

  it('matches the RESOLVED entity, not a prefix of the callsign', () => {
    excludeGermany()
    mount({ stations: [station({ call: 'DL7ZZ', country: 'United States' })] })
    expect(showsCall('DL7ZZ')).toBe(true)
  })
})

describe('the roster never hides the QSO', () => {
  it('keeps the selected station — the one we are working', () => {
    excludeGermany()
    mount({ selectedCall: 'DL1ABC' })
    expect(showsCall('DL1ABC')).toBe(true)
  })
})

describe('needed outranks excluded, on the same two claims as Band Activity', () => {
  it('keeps a new ENTITY from an excluded country', () => {
    excludeGermany()
    mount({
      needAlertsByCall: new Map([['DL1ABC', [alert('DL1ABC', ['NewEntity'])]]]),
      band: '20m',
      feedMode: 'FT8',
    })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('keeps a new BAND slot from an excluded country', () => {
    excludeGermany()
    mount({
      needAlertsByCall: new Map([['DL1ABC', [alert('DL1ABC', ['NewBand'])]]]),
      band: '20m',
      feedMode: 'FT8',
    })
    expect(showsCall('DL1ABC')).toBe(true)
  })

  it('does NOT keep a mere Confirm — routine in a country you have worked for years', () => {
    excludeGermany()
    mount({
      needAlertsByCall: new Map([['DL1ABC', [alert('DL1ABC', ['Confirm'])]]]),
      band: '20m',
      feedMode: 'FT8',
    })
    expect(showsCall('DL1ABC')).toBe(false)
  })
})

describe('the roster says what it is hiding', () => {
  it('counts only the rows it SHOWS', () => {
    excludeGermany()
    mount()
    expect(screen.getByText('1', { selector: '.or-count' })).toBeTruthy()
  })

  it('shows the hidden-country chip, and clears it in one click', () => {
    excludeGermany()
    mount()
    expect(screen.getByTestId('or-hidden').textContent).toContain('1 country hidden')
    fireEvent.click(screen.getByRole('button', { name: /clear country filter/i }))
    expect(showsCall('DL1ABC')).toBe(true)
    expect(screen.queryByTestId('or-hidden')).toBeNull()
  })

  it('says nothing when nothing is excluded', () => {
    mount()
    expect(screen.queryByTestId('or-hidden')).toBeNull()
  })
})

describe('the opt-in "hide them even when they are new to you" tick (#680)', () => {
  const needs = (tags: NeedTag[]) => ({
    needAlertsByCall: new Map([['DL1ABC', [alert('DL1ABC', tags)]]]),
    band: '20m',
    feedMode: 'FT8' as const,
  })

  it('ticked, the roster hides a new band slot and a new entity from a hidden country too', () => {
    excludeGermany()
    localStorage.setItem('nexus.decodes.countryExclude.hideNeeded', '1')
    mount(needs(['NewBand']))
    expect(showsCall('DL1ABC')).toBe(false)
    cleanup()
    mount(needs(['NewEntity']))
    expect(showsCall('DL1ABC')).toBe(false)
    expect(showsCall('F5XYZ')).toBe(true)
  })

  it('ticked, still keeps the station we are working', () => {
    excludeGermany()
    localStorage.setItem('nexus.decodes.countryExclude.hideNeeded', '1')
    mount({ ...needs(['NewBand']), selectedCall: 'DL1ABC' })
    expect(showsCall('DL1ABC')).toBe(true)
  })
})

// #822: Band Activity never hides a station calling you or the one being worked, and the menu says the same of the
// roster. The rows here carry a new band slot, so both states of the switch are asked.
describe('a station calling me and the one being worked stay, the switch off or on', () => {
  const calling = (call: string, to: string | null) => dl({ call, calling: to })
  const heard = [calling('DL1ABC', null), calling('DL2CAL', 'KD9TAW'), calling('DL3XX', 'W1AW'), calling('DL4CQ', null), fr()]

  for (const on of ['0', '1']) {
    it(`switch ${on}: they stay, the rest of the hidden country goes`, () => {
      excludeGermany()
      localStorage.setItem('nexus.decodes.countryExclude.hideNeeded', on)
      mount({ stations: heard, workingCall: 'DL1ABC', myCall: 'KD9TAW' })
      expect(showsCall('DL1ABC'), 'being worked').toBe(true)
      expect(showsCall('DL2CAL'), 'calling me').toBe(true)
      expect(showsCall('DL3XX'), 'calling another station').toBe(false)
      expect(showsCall('DL4CQ'), 'calling CQ').toBe(false)
      expect(showsCall('F5XYZ')).toBe(true)
    })
  }

  it('knows my call as sent: portable, or hashed', () => {
    excludeGermany()
    mount({ stations: [calling('DL2CAL', 'KD9TAW/P'), calling('DL5HSH', '<KD9TAW>')], myCall: 'KD9TAW' })
    expect(showsCall('DL2CAL')).toBe(true)
    expect(showsCall('DL5HSH')).toBe(true)
  })

  it('with no call of my own set, nobody is calling me', () => {
    excludeGermany()
    mount({ stations: [calling('DL2CAL', '')], myCall: '' })
    expect(showsCall('DL2CAL')).toBe(false)
  })
})

describe('Europe hidden for good (#822)', () => {
  it('hides a European station that is a new band slot, and nobody else', async () => {
    localStorage.setItem(COUNTRY_EXCLUDE_CONTINENTS_KEY, '["EU"]')
    localStorage.setItem('nexus.decodes.countryExclude.hideNeeded', '1')
    const all = ['DL1ABC', 'F5XYZ', 'JA1ABC', '1ABC']
    mount({
      stations: [dl(), fr(), station({ call: 'JA1ABC', country: 'Japan' }), station({ call: '1ABC', country: null })],
      needAlertsByCall: new Map(all.map((c) => [c, [alert(c, ['NewBand'])]])),
      band: '20m',
      feedMode: 'FT8',
    })
    await vi.waitFor(() => expect(showsCall('DL1ABC')).toBe(false))
    expect(showsCall('F5XYZ')).toBe(false)
    expect(showsCall('JA1ABC')).toBe(true)
    expect(showsCall('1ABC'), 'country unknown').toBe(true)
  })
})
